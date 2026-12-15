"""Optional BTC-ISMIR19 (Bi-Directional Transformer for Chord Recognition) ONNX adapter."""

from pathlib import Path
from typing import List, Optional

import librosa
import numpy as np

from app.services.chord_recognition.base import ChordAnalysisResult, ChordAnalyzer, ChordPrediction
from app.services.chord_recognition.music_theory import (
    SHARP_NOTES,
    estimate_key_from_chroma,
    harte_to_display,
)

# Standard 170-class BTC large_voca ordering (12 roots * 14 qualities + N + X)
BTC_QUALITIES = [
    "maj", "min", "dim", "aug", "min6", "maj6", "min7",
    "minmaj7", "maj7", "7", "dim7", "hdim7", "sus2", "sus4",
]


def build_btc_170_vocab() -> List[str]:
    vocab = []
    for root in SHARP_NOTES:
        for qual in BTC_QUALITIES:
            vocab.append(f"{root}:{qual}")
    vocab.append("N")
    vocab.append("X")
    return vocab


class BTCChordAnalyzer(ChordAnalyzer):
    """
    Runs a user-supplied BTC-ISMIR19 ONNX model checkpoint (`btc_chords.onnx`).
    See docs/LICENSE_AND_ATTRIBUTION.md for why checkpoints are not bundled.
    """

    name = "btc_ismir19"
    version = "1.0.0"

    def __init__(self, model_path: Path):
        self.model_path = model_path
        if not self.model_path.exists():
            raise FileNotFoundError(f"BTC ONNX model not found at {self.model_path}")
        try:
            import onnxruntime as ort
        except ImportError as exc:
            raise RuntimeError("onnxruntime is required for BTCChordAnalyzer. Install requirements-ml.txt.") from exc
        self.session = ort.InferenceSession(str(self.model_path), providers=["CPUExecutionProvider"])
        self.vocab = build_btc_170_vocab()

    def analyze(
        self,
        audio_path: Path,
        beats: Optional[List[float]] = None,
        bars: Optional[List[dict]] = None,
    ) -> ChordAnalysisResult:
        # BTC-ISMIR19 preprocessing: sr=22050, n_bins=144, bins_per_octave=24, hop_length=2048
        y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
        duration = float(len(y) / sr) if sr > 0 else 0.0
        cqt = np.abs(
            librosa.cqt(
                y=y,
                sr=sr,
                hop_length=2048,
                n_bins=144,
                bins_per_octave=24,
                fmin=librosa.note_to_hz("C1"),
            )
        )
        log_cqt = np.log(cqt + 1e-6).T  # [T, 144]
        mean = np.mean(log_cqt)
        std = np.std(log_cqt) + 1e-8
        feat = ((log_cqt - mean) / std).astype(np.float32)

        input_name = self.session.get_inputs()[0].name
        logits = self.session.run(None, {input_name: feat[None, :, :]})[0][0]  # [T, C]
        exp_l = np.exp(logits - np.max(logits, axis=1, keepdims=True))
        probs = exp_l / np.sum(exp_l, axis=1, keepdims=True)
        preds = np.argmax(probs, axis=1)

        chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=2048)
        detected_key, key_conf = estimate_key_from_chroma(np.mean(chroma, axis=1))

        times = librosa.frames_to_time(np.arange(len(preds) + 1), sr=sr, hop_length=2048)
        times[-1] = duration

        chords: List[ChordPrediction] = []
        start_idx = 0
        for t in range(1, len(preds) + 1):
            if t == len(preds) or preds[t] != preds[start_idx]:
                idx = int(preds[start_idx])
                raw_lbl = self.vocab[idx] if idx < len(self.vocab) else "N"
                disp = harte_to_display(raw_lbl)
                conf = float(np.mean(probs[start_idx:t, idx]))
                st = round(float(times[start_idx]), 3)
                et = round(float(times[min(t, len(times) - 1)]), 3)
                if et > st + 0.05:
                    chords.append(ChordPrediction(start_time=st, end_time=et, chord_name=disp, confidence=round(conf, 3)))
                start_idx = t

        return ChordAnalysisResult(
            detected_key=detected_key,
            key_confidence=key_conf,
            chords=chords,
            analyzer_name=self.name,
            analysis_version=self.version,
        )
