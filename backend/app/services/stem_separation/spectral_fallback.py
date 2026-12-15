"""
CPU-ready DSP 4-stem separator fallback (HPSS + mid/side + Butterworth band filters).
Streams audio in padded ~15-second chunks so peak memory stays under ~60 MB on 512 MB containers.
"""

import gc
from pathlib import Path
from typing import Callable, Dict, List, Optional

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt

from app.services.audio_io import convert_wav_to_stereo_44k
from app.services.stem_separation.base import StemOutput, StemSeparationProvider

STEM_NAMES = ("vocals", "drums", "bass", "other")


def _butter_bandpass(low_hz: Optional[float], high_hz: Optional[float], sr: int, order: int = 4):
    nyq = 0.5 * sr
    if low_hz is None and high_hz is not None:
        return butter(order, min(high_hz / nyq, 0.99), btype="low", output="sos")
    if high_hz is None and low_hz is not None:
        return butter(order, max(low_hz / nyq, 0.001), btype="high", output="sos")
    assert low_hz is not None and high_hz is not None
    return butter(order, [max(low_hz / nyq, 0.001), min(high_hz / nyq, 0.99)], btype="band", output="sos")


def _update_bin_peaks(
    bin_peaks: np.ndarray,
    arr: np.ndarray,
    pos: int,
    num_samples: int,
    num_bins: int = 600,
) -> None:
    """Update global 600-bin waveform peaks incrementally from a written stereo chunk."""
    if arr.size == 0 or num_samples <= 0:
        return
    mono_abs = np.abs(np.mean(arr, axis=1))
    chunk_len = len(mono_abs)
    start_bin = int((pos * num_bins) // num_samples)
    end_bin = min(num_bins - 1, int(((pos + chunk_len - 1) * num_bins) // num_samples))

    for b in range(start_bin, end_bin + 1):
        b_start = int((b * num_samples) // num_bins) - pos
        b_end = int(((b + 1) * num_samples) // num_bins) - pos
        s0 = max(0, b_start)
        s1 = min(chunk_len, max(b_end, s0 + 1))
        if s0 < s1:
            local_max = float(np.max(mono_abs[s0:s1]))
            if local_max > bin_peaks[b]:
                bin_peaks[b] = local_max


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
            progress_cb(12, "Normalizing audio to 44.1 kHz stereo...")
        sr, duration = convert_wav_to_stereo_44k(audio_path, stereo_wav)

        num_bins = 600
        peak_arrays: Dict[str, np.ndarray] = {name: np.zeros(num_bins, dtype=np.float32) for name in STEM_NAMES}
        out_paths: Dict[str, Path] = {name: output_dir / f"{name}.wav" for name in STEM_NAMES}

        with sf.SoundFile(str(stereo_wav), "r") as infile:
            num_samples = infile.frames
            sr = infile.samplerate

            sos_low = _butter_bandpass(None, 180.0, sr)
            sos_voc = _butter_bandpass(220.0, 4500.0, sr)

            chunk_samples = 15 * sr
            pad_samples = sr

            writers: Dict[str, sf.SoundFile] = {
                name: sf.SoundFile(str(out_paths[name]), mode="w", samplerate=sr, channels=2, subtype="PCM_16")
                for name in STEM_NAMES
            }

            try:
                pos = 0
                while pos < num_samples:
                    valid_end = min(num_samples, pos + chunk_samples)
                    read_start = max(0, pos - pad_samples)
                    read_end = min(num_samples, valid_end + pad_samples)
                    trim_start = pos - read_start
                    valid_len = valid_end - pos

                    infile.seek(read_start)
                    chunk = infile.read(read_end - read_start, dtype="float32", always_2d=True)
                    if chunk.shape[1] == 1:
                        chunk = np.column_stack([chunk[:, 0], chunk[:, 0]])
                    elif chunk.shape[1] > 2:
                        chunk = chunk[:, :2]

                    left = chunk[:, 0]
                    right = chunk[:, 1]
                    mid = 0.5 * (left + right)
                    side = 0.5 * (left - right)

                    mid_harm, mid_perc = librosa.effects.hpss(mid, margin=2.0)
                    _, side_perc = librosa.effects.hpss(side, margin=2.0)

                    bass_mono = sosfiltfilt(sos_low, mid_harm)
                    vocals_mono = sosfiltfilt(sos_voc, mid_harm) * 0.92

                    # Slice out padding before allocating stereo stem arrays
                    v_sl = slice(trim_start, trim_start + valid_len)
                    bass = np.column_stack([bass_mono[v_sl], bass_mono[v_sl]])
                    drums = np.column_stack([mid_perc[v_sl] + side_perc[v_sl], mid_perc[v_sl] - side_perc[v_sl]])
                    vocals = np.column_stack([vocals_mono[v_sl], vocals_mono[v_sl]])
                    other = chunk[v_sl] - (bass + drums + vocals)

                    stem_chunks = {
                        "vocals": vocals,
                        "drums": drums,
                        "bass": bass,
                        "other": other,
                    }

                    for name, arr in stem_chunks.items():
                        clipped = np.clip(arr, -1.0, 1.0).astype(np.float32)
                        writers[name].write(clipped)
                        _update_bin_peaks(peak_arrays[name], clipped, pos, num_samples, num_bins=num_bins)

                    pos = valid_end
                    if progress_cb and num_samples > 0:
                        pct = 20 + int(75 * pos / num_samples)
                        progress_cb(pct, f"Separating stems ({int(100 * pos / num_samples)}%)...")

                    del chunk, left, right, mid, side, mid_harm, mid_perc, side_perc
                    del bass_mono, vocals_mono, bass, drums, vocals, other, stem_chunks
            finally:
                for w in writers.values():
                    w.close()

        gc.collect()

        outputs: List[StemOutput] = []
        for name in STEM_NAMES:
            peaks = peak_arrays[name]
            max_val = float(np.max(peaks)) if peaks.size else 0.0
            norm_peaks = [round(float(v / max_val), 4) for v in peaks] if max_val > 1e-8 else [0.0] * num_bins
            outputs.append(
                StemOutput(
                    instrument_name=name,
                    file_path=out_paths[name],
                    duration=round(duration, 3),
                    sample_rate=sr,
                    waveform_peaks=norm_peaks,
                    model_name=self.name,
                    is_experimental=False,
                )
            )

        if stereo_wav.exists():
            stereo_wav.unlink(missing_ok=True)

        return outputs
