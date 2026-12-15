"""Audio file validation (magic bytes + FFmpeg), decoding, normalization, and waveform peaks."""

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional, Tuple

import numpy as np
import soundfile as sf

from app.config import get_settings


SUPPORTED_FORMATS = {"mp3", "wav", "flac", "m4a", "aac", "ogg", "webm"}


class AudioValidationError(ValueError):
    """Raised when an uploaded file fails content validation or size/duration limits."""


@dataclass
class AudioMetadata:
    file_format: str
    duration: float
    sample_rate: int
    channels: int
    waveform_peaks: List[float]


def resolve_ffmpeg_executable() -> Optional[str]:
    """Return configured FFmpeg, system FFmpeg, or bundled imageio-ffmpeg binary."""
    settings = get_settings()
    if settings.ffmpeg_path and Path(settings.ffmpeg_path).exists():
        return settings.ffmpeg_path

    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg

    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return None


def detect_audio_format_from_bytes(header: bytes) -> Optional[str]:
    """Inspect actual file magic bytes rather than trusting filename extensions or MIME types."""
    if len(header) < 12:
        return None

    # WAV: RIFF....WAVE
    if header[:4] == b"RIFF" and header[8:12] == b"WAVE":
        return "wav"

    # FLAC: fLaC
    if header[:4] == b"fLaC":
        return "flac"

    # OGG: OggS
    if header[:4] == b"OggS":
        return "ogg"

    # WebM / Matroska (EBML header): 1A 45 DF A3
    if header[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"

    # MP3: ID3 tag or MPEG audio frame sync (11 set bits: 0xFF 0xE0..0xFF)
    if header[:3] == b"ID3":
        return "mp3"
    if header[0] == 0xFF and (header[1] & 0xE0) == 0xE0:
        # Distinguish ADTS AAC vs MP3 frame sync:
        # ADTS syncword is 0xFFF (12 bits) with layer bits (bits 13..14) == 00
        if (header[1] & 0xF6) == 0xF0:
            return "aac"
        return "mp3"

    # ISO BMFF (M4A / MP4 audio): ....ftyp
    if header[4:8] == b"ftyp":
        brand = header[8:12].decode("ascii", errors="ignore").lower()
        if brand in {"m4a ", "mp42", "isom", "iso2", "m4b ", "aac "}:
            return "m4a"
        return "m4a"

    return None


def compute_waveform_peaks(samples: np.ndarray, num_bins: int = 600) -> List[float]:
    """Compute normalized peak envelope in [0.0, 1.0] for fast frontend canvas rendering."""
    if samples.size == 0:
        return [0.0] * num_bins

    mono = np.mean(samples, axis=1) if samples.ndim > 1 else samples
    abs_samples = np.abs(mono.astype(np.float32))
    total = len(abs_samples)

    if total <= num_bins:
        peaks = np.interp(np.linspace(0, max(total - 1, 0), num_bins), np.arange(total), abs_samples)
    else:
        indices = np.linspace(0, total, num_bins + 1, dtype=int)
        peaks = np.array(
            [float(np.max(abs_samples[indices[i] : max(indices[i + 1], indices[i] + 1)])) for i in range(num_bins)],
            dtype=np.float32,
        )

    max_val = float(np.max(peaks)) if peaks.size else 0.0
    if max_val > 1e-6:
        peaks = peaks / max_val
    return [round(float(x), 4) for x in peaks]


def validate_and_decode_audio(
    input_path: Path,
    normalized_wav_path: Path,
    max_duration_seconds: int,
) -> AudioMetadata:
    """Validate audio content, decode to mono 22050 Hz WAV safely, and extract metadata + peaks."""
    if not input_path.exists() or input_path.stat().st_size == 0:
        raise AudioValidationError("Uploaded audio file is empty.")

    with open(input_path, "rb") as f:
        header = f.read(64)

    detected_fmt = detect_audio_format_from_bytes(header)
    if not detected_fmt or detected_fmt not in SUPPORTED_FORMATS:
        raise AudioValidationError(
            "Unsupported or corrupted audio file. File contents do not match MP3, WAV, FLAC, M4A, AAC, or OGG."
        )

    ffmpeg_exe = resolve_ffmpeg_executable()

    # Try decoding/normalizing with FFmpeg first (handles all 6 formats safely)
    if ffmpeg_exe:
        cmd = [
            ffmpeg_exe,
            "-y",
            "-v",
            "error",
            "-i",
            str(input_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "22050",
            "-sample_fmt",
            "s16",
            str(normalized_wav_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, shell=False, timeout=120)
        if proc.returncode != 0 or not normalized_wav_path.exists():
            raise AudioValidationError(
                f"Audio decoding failed. The file may be corrupted ({proc.stderr.strip()[:200]})."
            )

        # Read normalized WAV for exact duration and waveform peaks
        samples, sr = sf.read(str(normalized_wav_path), dtype="float32")
        duration = float(len(samples) / sr) if sr > 0 else 0.0
        channels = 1
        # If input is natively readable by soundfile (WAV/FLAC/OGG), inspect original SR/channels
        try:
            info = sf.info(str(input_path))
            orig_sr = int(info.samplerate)
            orig_channels = int(info.channels)
        except Exception:
            orig_sr = sr
            orig_channels = channels
    else:
        # Fallback to soundfile directly (works for WAV/FLAC/OGG without FFmpeg)
        try:
            info = sf.info(str(input_path))
            samples, orig_sr = sf.read(str(input_path), dtype="float32")
        except Exception as exc:
            raise AudioValidationError(
                f"FFmpeg is not available and soundfile could not decode this {detected_fmt.upper()} file."
            ) from exc

        orig_channels = int(info.channels)
        mono = np.mean(samples, axis=1) if samples.ndim > 1 else samples
        duration = float(len(mono) / orig_sr) if orig_sr > 0 else 0.0
        # Resample to 22050 Hz if needed
        if orig_sr != 22050:
            import librosa
            mono = librosa.resample(mono, orig_sr=orig_sr, target_sr=22050)
            sr = 22050
        else:
            sr = orig_sr
        sf.write(str(normalized_wav_path), mono, sr, subtype="PCM_16")
        samples = mono

    if duration <= 0.1:
        raise AudioValidationError("Audio duration is too short (must be > 0.1s).")
    if duration > max_duration_seconds:
        raise AudioValidationError(
            f"Audio duration ({duration:.1f}s) exceeds the maximum limit of {max_duration_seconds}s."
        )

    peaks = compute_waveform_peaks(samples, num_bins=600)
    return AudioMetadata(
        file_format=detected_fmt,
        duration=round(duration, 3),
        sample_rate=orig_sr,
        channels=orig_channels,
        waveform_peaks=peaks,
    )


def convert_wav_to_stereo_44k(input_path: Path, output_wav_path: Path) -> Tuple[int, float]:
    """Ensure a high-quality 44100 Hz stereo WAV exists for stem separation."""
    ffmpeg_exe = resolve_ffmpeg_executable()
    if ffmpeg_exe:
        cmd = [
            ffmpeg_exe,
            "-y",
            "-v",
            "error",
            "-i",
            str(input_path),
            "-vn",
            "-ac",
            "2",
            "-ar",
            "44100",
            "-sample_fmt",
            "s16",
            str(output_wav_path),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, shell=False, timeout=180)
        if proc.returncode != 0 or not output_wav_path.exists():
            raise AudioValidationError(f"Failed to prepare stereo WAV: {proc.stderr.strip()[:200]}")
        info = sf.info(str(output_wav_path))
        return int(info.samplerate), float(info.duration)

    samples, sr = sf.read(str(input_path), dtype="float32")
    if samples.ndim == 1:
        samples = np.column_stack([samples, samples])
    elif samples.shape[1] > 2:
        samples = samples[:, :2]
    if sr != 44100:
        import librosa
        left = librosa.resample(samples[:, 0], orig_sr=sr, target_sr=44100)
        right = librosa.resample(samples[:, 1], orig_sr=sr, target_sr=44100)
        samples = np.column_stack([left, right])
        sr = 44100
    sf.write(str(output_wav_path), samples, sr, subtype="PCM_16")
    return sr, float(len(samples) / sr)
