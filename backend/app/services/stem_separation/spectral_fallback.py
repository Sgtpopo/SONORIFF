"""
CPU-ready DSP 4-stem separator fallback (HPSS + mid/side + Butterworth band filters).
Produces synchronized WAV stems (vocals, drums, bass, other) when neural Demucs is not installed.
"""

from pathlib import Path
from typing import Callable, Dict, List, Optional

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt

from app.services.audio_io import compute_waveform_peaks, convert_wav_to_stereo_44k
from app.services.stem_separation.base import StemOutput, StemSeparationProvider


def _butter_bandpass(low_hz: Optional[float], high_hz: Optional[float], sr: int, order: int = 4):
    nyq = 0.5 * sr
    if low_hz is None and high_hz is not None:
        return butter(order, min(high_hz / nyq, 0.99), btype="low", output="sos")
    if high_hz is None and low_hz is not None:
        return butter(order, max(low_hz / nyq, 0.001), btype="high", output="sos")
    assert low_hz is not None and high_hz is not None
    return butter(order, [max(low_hz / nyq, 0.001), min(high_hz / nyq, 0.99)], btype="band", output="sos")


class SpectralFallbackProvider(StemSeparationProvider):
    name = "spectral-fallback"

    def is_available(self) -> bool:
        return True

    def separate(
        self,
        audio_path: Path,
        output_dir: Path,
        mode: str = "4stem",
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> List[StemOutput]:
        output_dir.mkdir(parents=True, exist_ok=True)
        stereo_wav = output_dir / "_input_44k.wav"

        if progress_cb:
            progress_cb(15, "Normalizing audio to 44.1 kHz stereo...")
        sr, duration = convert_wav_to_stereo_44k(audio_path, stereo_wav)

        samples, sr = sf.read(str(stereo_wav), dtype="float32")
        if samples.ndim == 1:
            samples = np.column_stack([samples, samples])
        left = samples[:, 0]
        right = samples[:, 1]
        num_samples = len(left)

        if progress_cb:
            progress_cb(35, "Separating harmonic and percussive components...")

        # Mid/Side decomposition
        mid = 0.5 * (left + right)
        side = 0.5 * (left - right)

        # HPSS on mid and side
        mid_harm, mid_perc = librosa.effects.hpss(mid, margin=2.0)
        side_harm, side_perc = librosa.effects.hpss(side, margin=2.0)

        if progress_cb:
            progress_cb(60, "Isolating bass, drums, vocals, and accompaniment bands...")

        # 1. Bass (< 180 Hz harmonic mid)
        sos_low = _butter_bandpass(None, 180.0, sr)
        bass_mono = sosfiltfilt(sos_low, mid_harm)
        bass = np.column_stack([bass_mono, bass_mono])

        # 2. Drums (percussive mid + side)
        drums_l = mid_perc + side_perc
        drums_r = mid_perc - side_perc
        drums = np.column_stack([drums_l, drums_r])

        # 3. Vocals (center-panned harmonic 220 Hz - 4.5 kHz)
        sos_voc = _butter_bandpass(220.0, 4500.0, sr)
        vocals_mono = sosfiltfilt(sos_voc, mid_harm) * 0.92
        vocals = np.column_stack([vocals_mono, vocals_mono])

        # 4. Other (residual so stems sum cleanly toward original)
        other = samples - (bass + drums + vocals)

        stem_arrays: Dict[str, np.ndarray] = {
            "vocals": vocals,
            "drums": drums,
            "bass": bass,
            "other": other,
        }

        outputs: List[StemOutput] = []
        total_stems = len(stem_arrays)
        for idx, (inst_name, arr) in enumerate(stem_arrays.items()):
            # Ensure exact sample count and clip safely
            arr = np.clip(arr[:num_samples], -1.0, 1.0).astype(np.float32)
            out_path = output_dir / f"{inst_name}.wav"
            sf.write(str(out_path), arr, sr, subtype="PCM_16")
            peaks = compute_waveform_peaks(arr, num_bins=600)
            outputs.append(
                StemOutput(
                    instrument_name=inst_name,
                    file_path=out_path,
                    duration=round(duration, 3),
                    sample_rate=sr,
                    waveform_peaks=peaks,
                    model_name=self.name,
                    is_experimental=False,
                )
            )
            if progress_cb:
                progress_cb(70 + int(25 * (idx + 1) / total_stems), f"Exported {inst_name} stem")

        if stereo_wav.exists():
            stereo_wav.unlink(missing_ok=True)

        return outputs
