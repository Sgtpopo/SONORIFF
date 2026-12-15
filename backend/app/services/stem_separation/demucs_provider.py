"""Optional neural Demucs (adefossez/demucs) 4-stem and 6-stem separation provider."""

import importlib.util
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Callable, List, Optional

import soundfile as sf

from app.services.audio_io import compute_waveform_peaks, convert_wav_to_stereo_44k
from app.services.stem_separation.base import StemOutput, StemSeparationProvider


class DemucsProvider(StemSeparationProvider):
    name = "demucs"

    def is_available(self) -> bool:
        return importlib.util.find_spec("demucs") is not None

    def separate(
        self,
        audio_path: Path,
        output_dir: Path,
        mode: str = "4stem",
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> List[StemOutput]:
        if not self.is_available():
            raise RuntimeError("Demucs is not installed. Install backend/requirements-ml.txt to enable neural stems.")

        output_dir.mkdir(parents=True, exist_ok=True)
        model_name = "htdemucs_6s" if mode == "6stem" else "htdemucs"
        stereo_wav = output_dir / "_demucs_input.wav"

        if progress_cb:
            progress_cb(10, f"Preparing audio for {model_name}...")
        sr, duration = convert_wav_to_stereo_44k(audio_path, stereo_wav)

        demucs_tmp = output_dir / "_demucs_tmp"
        cmd = [
            sys.executable,
            "-m",
            "demucs",
            "-n",
            model_name,
            "-o",
            str(demucs_tmp),
            str(stereo_wav),
        ]

        if progress_cb:
            progress_cb(25, f"Running neural {model_name} separation (this may take a few minutes on CPU)...")

        proc = subprocess.run(cmd, capture_output=True, text=True, shell=False, timeout=900)
        if proc.returncode != 0:
            raise RuntimeError(f"Demucs failed: {proc.stderr.strip()[:300]}")

        stem_folder = demucs_tmp / model_name / stereo_wav.stem
        expected_stems = (
            ["vocals", "drums", "bass", "guitar", "piano", "other"]
            if mode == "6stem"
            else ["vocals", "drums", "bass", "other"]
        )

        outputs: List[StemOutput] = []
        for idx, inst in enumerate(expected_stems):
            src_file = stem_folder / f"{inst}.wav"
            if not src_file.exists():
                continue
            dst_file = output_dir / f"{inst}.wav"
            shutil.move(str(src_file), str(dst_file))
            samples, out_sr = sf.read(str(dst_file), dtype="float32")
            out_dur = round(float(len(samples) / out_sr), 3) if out_sr > 0 else duration
            peaks = compute_waveform_peaks(samples, num_bins=600)
            outputs.append(
                StemOutput(
                    instrument_name=inst,
                    file_path=dst_file,
                    duration=out_dur,
                    sample_rate=int(out_sr),
                    waveform_peaks=peaks,
                    model_name=model_name,
                    is_experimental=(inst in {"guitar", "piano"}),
                )
            )
            if progress_cb:
                progress_cb(75 + int(20 * (idx + 1) / len(expected_stems)), f"Finalized {inst} stem")

        shutil.rmtree(demucs_tmp, ignore_errors=True)
        stereo_wav.unlink(missing_ok=True)
        return outputs
