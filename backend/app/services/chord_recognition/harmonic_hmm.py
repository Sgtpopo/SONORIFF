"""Built-in permissive ChordAnalyzer using HPSS + Beat-Synchronous CQT + Diatonic/Triad Priors + Viterbi HMM."""

from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import librosa
import numpy as np

from app.services.chord_recognition.base import ChordAnalysisResult, ChordAnalyzer, ChordPrediction
from app.services.chord_recognition.music_theory import (
    NOTE_TO_PC,
    SHARP_NOTES,
    build_chord_templates,
    estimate_key_from_chroma,
)


def _diatonic_chords_for_key(key_name: str) -> Set[str]:
    """Return the 7 standard diatonic chords for a major or minor key."""
    is_minor = key_name.endswith("m") and not key_name.endswith("dim")
    root_str = key_name[:-1] if is_minor else key_name
    root_pc = NOTE_TO_PC.get(root_str, 0)

    if is_minor:
        # Natural & harmonic minor common chords: i, iidim, III, iv, v, V, VI, VII
        intervals = [(0, "m"), (2, "dim"), (3, ""), (5, "m"), (7, "m"), (7, ""), (7, "7"), (8, ""), (10, "")]
    else:
        # Major: I, ii, iii, IV, V, V7, vi, viidim
        intervals = [(0, ""), (2, "m"), (4, "m"), (5, ""), (7, ""), (7, "7"), (9, "m"), (11, "dim")]

    return {f"{SHARP_NOTES[(root_pc + iv) % 12]}{qual}" for iv, qual in intervals}


def _viterbi_decode(log_probs: np.ndarray, stay_prob: float = 0.80) -> np.ndarray:
    """Decode optimal state sequence through beat-synchronous log-probabilities."""
    num_steps, num_states = log_probs.shape
    if num_steps == 0:
        return np.array([], dtype=int)

    log_stay = np.log(max(stay_prob, 1e-6))
    log_switch = np.log(max((1.0 - stay_prob) / max(num_states - 1, 1), 1e-9))

    dp = np.zeros((num_steps, num_states), dtype=np.float64)
    back = np.zeros((num_steps, num_states), dtype=np.int32)
    dp[0] = log_probs[0]

    for t in range(1, num_steps):
        prev = dp[t - 1]
        best_prev_idx = int(np.argmax(prev))
        best_prev_val = prev[best_prev_idx]

        switch_val = best_prev_val + log_switch
        stay_vals = prev + log_stay

        use_stay = stay_vals >= switch_val
        dp[t] = np.where(use_stay, stay_vals, switch_val) + log_probs[t]
        back[t] = np.where(use_stay, np.arange(num_states, dtype=np.int32), best_prev_idx)

    path = np.zeros(num_steps, dtype=np.int32)
    path[-1] = int(np.argmax(dp[-1]))
    for t in range(num_steps - 2, -1, -1):
        path[t] = back[t + 1, path[t + 1]]
    return path


class HarmonicTemplateHMMAnalyzer(ChordAnalyzer):
    """Signal-processing + music-theory beat-synchronous HMM chord recognizer."""

    name = "harmonic_hmm"
    version = "2.0.0"

    def __init__(self, sr: int = 22050, hop_length: int = 2048):
        self.sr = sr
        self.hop_length = hop_length
        self.labels, self.templates, self.simple_map = build_chord_templates()
        self.label_to_idx: Dict[str, int] = {lbl: i for i, lbl in enumerate(self.labels)}

    def analyze(
        self,
        audio_path: Path,
        beats: Optional[List[float]] = None,
        bars: Optional[List[dict]] = None,
    ) -> ChordAnalysisResult:
        y, sr = librosa.load(str(audio_path), sr=self.sr, mono=True)
        duration = float(len(y) / sr) if sr > 0 else 0.0
        if len(y) == 0 or duration <= 0.05:
            return ChordAnalysisResult(
                detected_key="C",
                key_confidence=0.0,
                chords=[],
                analyzer_name=self.name,
                analysis_version=self.version,
            )

        # Single memory-safe STFT for HPSS energy + bass register, plus single CQT for accurate pitch chroma
        n_fft = 2048
        full_rms = librosa.feature.rms(y=y, frame_length=n_fft, hop_length=self.hop_length)[0]
        S = np.abs(librosa.stft(y, n_fft=n_fft, hop_length=self.hop_length)).astype(np.float32)
        S_harm, _ = librosa.decompose.hpss(S, kernel_size=17, margin=1.0)

        chroma = librosa.feature.chroma_cqt(
            y=y,
            sr=sr,
            hop_length=self.hop_length,
            n_chroma=12,
            bins_per_octave=24,
        )
        del y

        # Bass-register chroma (45 Hz - 240 Hz) directly from S_harm bins (zero extra CQT)
        freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)
        bass_mask = (freqs >= 45.0) & (freqs <= 240.0)
        bass_chroma = np.zeros((12, chroma.shape[1]), dtype=np.float32)
        for bin_idx in np.where(bass_mask)[0]:
            pc = int(round(librosa.hz_to_midi(freqs[bin_idx]))) % 12
            bass_chroma[pc] += S_harm[bin_idx, : chroma.shape[1]]
        bass_chroma = bass_chroma / (np.linalg.norm(bass_chroma, axis=0, keepdims=True) + 1e-8)

        # Preserve true time-domain RMS scale using harmonic energy ratio
        s_energy = np.sum(S * S, axis=0) + 1e-10
        h_energy = np.sum(S_harm * S_harm, axis=0)
        harm_ratio = np.clip(h_energy / s_energy, 0.0, 1.0)
        n_rms = min(len(full_rms), len(harm_ratio))
        full_rms = full_rms[:n_rms]
        harm_rms = full_rms * np.sqrt(harm_ratio[:n_rms])
        del S, S_harm, s_energy, h_energy, harm_ratio

        num_frames = chroma.shape[1]
        harm_rms = harm_rms[:num_frames]
        full_rms = full_rms[:num_frames]

        # Key estimation from energy-weighted harmonic chroma
        chroma_weighted = chroma * np.maximum(harm_rms, 1e-4)
        detected_key, key_confidence = estimate_key_from_chroma(np.mean(chroma_weighted, axis=1))
        diatonic_set = _diatonic_chords_for_key(detected_key)

        # Build beat-synchronous pooling intervals (or 0.5s grid if no beats provided)
        if beats and len(beats) >= 2:
            median_ibi = float(np.median(np.diff(beats)))
            step = 2 if median_ibi < 0.36 and len(beats) >= 4 else 1
            grid = [0.0] + [float(b) for b in beats[::step] if 0.15 < b < duration - 0.15] + [duration]
        else:
            grid = list(np.arange(0.0, duration, 0.5)) + [duration]

        # Deduplicate, ensure minimum step (>= 0.25s), and subdivide large gaps (> 0.75s)
        clean_grid = [0.0]
        for t in grid[1:]:
            if t - clean_grid[-1] >= 0.25:
                clean_grid.append(round(float(t), 3))
        if clean_grid[-1] < duration:
            if duration - clean_grid[-1] < 0.25 and len(clean_grid) > 1:
                clean_grid[-1] = round(duration, 3)
            else:
                clean_grid.append(round(duration, 3))

        dense_grid = [clean_grid[0]]
        for t_next in clean_grid[1:]:
            prev_t = dense_grid[-1]
            gap = t_next - prev_t
            if gap > 0.75:
                n_sub = max(2, int(round(gap / 0.5)))
                for k in range(1, n_sub):
                    dense_grid.append(round(prev_t + (gap * k) / n_sub, 3))
            dense_grid.append(t_next)
        clean_grid = dense_grid

        frame_times = librosa.frames_to_time(np.arange(num_frames), sr=sr, hop_length=self.hop_length)
        num_steps = len(clean_grid) - 1

        # Pool features over each beat/half-bar window using median (robust against passing tones!)
        pooled_chroma = np.zeros((12, num_steps), dtype=np.float64)
        pooled_bass = np.zeros((12, num_steps), dtype=np.float64)
        pooled_harm_rms = np.zeros(num_steps, dtype=np.float64)
        pooled_full_rms = np.zeros(num_steps, dtype=np.float64)

        for i in range(num_steps):
            t0, t1 = clean_grid[i], clean_grid[i + 1]
            mask = (frame_times >= t0) & (frame_times < t1)
            if not np.any(mask):
                idx = int(np.argmin(np.abs(frame_times - 0.5 * (t0 + t1))))
                mask = np.zeros(num_frames, dtype=bool)
                mask[idx] = True
            pooled_chroma[:, i] = np.median(chroma[:, mask], axis=1)
            pooled_bass[:, i] = np.median(bass_chroma[:, mask], axis=1)
            pooled_harm_rms[i] = float(np.median(harm_rms[mask]))
            pooled_full_rms[i] = float(np.median(full_rms[mask]))

        chroma_norm = pooled_chroma / (np.linalg.norm(pooled_chroma, axis=0, keepdims=True) + 1e-8)
        sim = chroma_norm.T @ self.templates.T  # [num_steps, N_chords]

        # Apply bass-root bonus + triad-first prior + diatonic key prior
        prior_vec = np.zeros(len(self.labels), dtype=np.float64)
        for idx, lbl in enumerate(self.labels):
            root_str = lbl[:2] if len(lbl) > 1 and lbl[1] == "#" else lbl[0]
            if root_str in SHARP_NOTES:
                root_pc = SHARP_NOTES.index(root_str)
                sim[:, idx] += 0.08 * pooled_bass[root_pc, :]

            # Clean major/minor triads get a stability prior so passing tones don't trigger sus2/sus4/mMaj7
            is_triad = self.simple_map.get(lbl) is None
            if is_triad and not lbl.endswith(("dim", "aug")):
                prior_vec[idx] += 0.095
            if lbl in diatonic_set:
                prior_vec[idx] += 0.055

        scored_chords = sim + prior_vec[None, :]

        # No-Chord ("N") detection for silent or percussive-only passages
        all_labels = self.labels + ["N"]
        global_harm_peak = float(np.percentile(pooled_harm_rms, 95)) if pooled_harm_rms.size else 0.0
        max_sim = np.max(sim, axis=1)

        p_c = np.maximum(chroma_norm, 1e-6)
        p_c = p_c / np.sum(p_c, axis=0, keepdims=True)
        entropy = -np.sum(p_c * np.log(p_c), axis=0) / np.log(12.0)

        no_chord_score = np.full(num_steps, 0.35, dtype=np.float64)
        for i in range(num_steps):
            is_quiet = global_harm_peak > 1e-5 and pooled_harm_rms[i] < 0.03 * global_harm_peak
            is_perc_only = (
                pooled_full_rms[i] > 1e-4
                and (pooled_harm_rms[i] / (pooled_full_rms[i] + 1e-6)) < 0.14
                and max_sim[i] < 0.72
            )
            is_noisy = entropy[i] > 0.95 and max_sim[i] < 0.65
            if is_quiet or is_perc_only or is_noisy or pooled_full_rms[i] < 5e-5:
                no_chord_score[i] = 1.25

        scores = np.column_stack([scored_chords, no_chord_score])

        # Viterbi HMM decoding over beat-synchronous steps
        temperature = 0.045
        scaled = (scores - np.max(scores, axis=1, keepdims=True)) / temperature
        exp_s = np.exp(scaled)
        probs = exp_s / np.sum(exp_s, axis=1, keepdims=True)
        log_probs = np.log(np.maximum(probs, 1e-9))

        path = _viterbi_decode(log_probs, stay_prob=0.55)

        # Compute calibrated per-step confidence from cosine similarity & runner-up margin
        step_conf = np.zeros(num_steps, dtype=np.float64)
        for i in range(num_steps):
            chosen = int(path[i])
            if chosen == len(self.labels):  # N
                step_conf[i] = 0.85 if no_chord_score[i] > 1.0 else 0.55
            else:
                best_s = float(sim[i, chosen])
                row_sorted = np.sort(scored_chords[i])
                margin = float(row_sorted[-1] - row_sorted[-2]) if len(row_sorted) > 1 else 0.05
                # Calibrated confidence in [0.35, 0.98]
                conf_val = 0.35 + 0.45 * max(0.0, min(1.0, (best_s - 0.55) / 0.40)) + 0.18 * max(0.0, min(1.0, margin / 0.12))
                step_conf[i] = round(min(0.98, max(0.35, conf_val)), 3)

        # Group contiguous identical chords
        merged: List[Tuple[float, float, str, float]] = []
        for i in range(num_steps):
            st = clean_grid[i]
            et = clean_grid[i + 1]
            lbl = all_labels[int(path[i])]
            conf = float(step_conf[i])
            if merged and merged[-1][2] == lbl:
                ps, pe, _, pconf = merged[-1]
                d1, d2 = pe - ps, et - st
                w_conf = (pconf * d1 + conf * d2) / max(d1 + d2, 1e-6)
                merged[-1] = (ps, et, lbl, round(w_conf, 3))
            else:
                merged.append((st, et, lbl, round(conf, 3)))

        # Absorb ultra-short segments (< 0.60s) into neighbor for clean progression
        cleaned: List[Tuple[float, float, str, float]] = []
        for seg in merged:
            if (seg[1] - seg[0]) < 0.60 and cleaned:
                ps, _, plbl, pconf = cleaned[-1]
                cleaned[-1] = (ps, seg[1], plbl, pconf)
            else:
                cleaned.append(seg)

        predictions: List[ChordPrediction] = []
        for st, et, lbl, conf in cleaned:
            if et <= st + 0.05:
                continue
            beat_pos = None
            bar_pos = None
            if beats:
                beat_idx = int(np.argmin(np.abs(np.array(beats) - st)))
                beat_pos = float(beat_idx + 1)
            if bars:
                for b in bars:
                    if b["start_time"] <= st + 0.08 < b["end_time"]:
                        bar_pos = int(b["bar_number"])
                        break
            predictions.append(
                ChordPrediction(
                    start_time=round(st, 3),
                    end_time=round(et, 3),
                    chord_name=lbl,
                    confidence=conf,
                    beat_position=beat_pos,
                    bar_position=bar_pos,
                )
            )

        return ChordAnalysisResult(
            detected_key=detected_key,
            key_confidence=key_confidence,
            chords=predictions,
            analyzer_name=self.name,
            analysis_version=self.version,
        )
