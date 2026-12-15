"""Music theory utilities: chord vocabulary, templates, key profiles, and transposition."""

import re
from typing import Dict, List, Optional, Tuple

import numpy as np

SHARP_NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
FLAT_NOTES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

NOTE_TO_PC: Dict[str, int] = {
    "C": 0, "B#": 0,
    "C#": 1, "Db": 1,
    "D": 2,
    "D#": 3, "Eb": 3,
    "E": 4, "Fb": 4,
    "F": 5, "E#": 5,
    "F#": 6, "Gb": 6,
    "G": 7,
    "G#": 8, "Ab": 8,
    "A": 9,
    "A#": 10, "Bb": 10,
    "B": 11, "Cb": 11,
}

# Keys that traditionally prefer flats
FLAT_KEYS = {"F", "Bb", "Eb", "Ab", "Db", "Gb", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm"}

# Chord qualities: (suffix, pitch-class intervals, weights, base_triad_suffix)
# Weights emphasize root and 3rd/7th character while penalizing missing tones gently.
CHORD_QUALITIES: List[Tuple[str, Tuple[int, ...], Tuple[float, ...], Optional[str]]] = [
    ("", (0, 4, 7), (1.0, 0.85, 0.78), None),                 # Major
    ("m", (0, 3, 7), (1.0, 0.88, 0.78), None),                # Minor
    ("7", (0, 4, 7, 10), (1.0, 0.80, 0.68, 0.75), ""),        # Dominant 7th
    ("maj7", (0, 4, 7, 11), (1.0, 0.80, 0.68, 0.78), ""),     # Major 7th
    ("m7", (0, 3, 7, 10), (1.0, 0.82, 0.68, 0.75), "m"),      # Minor 7th
    ("dim", (0, 3, 6), (1.0, 0.85, 0.85), None),              # Diminished
    ("m7b5", (0, 3, 6, 10), (1.0, 0.80, 0.80, 0.72), "dim"),  # Half-diminished
    ("aug", (0, 4, 8), (1.0, 0.85, 0.85), None),              # Augmented
    ("sus2", (0, 2, 7), (1.0, 0.82, 0.80), ""),               # Suspended 2nd
    ("sus4", (0, 5, 7), (1.0, 0.82, 0.80), ""),               # Suspended 4th
    ("6", (0, 4, 7, 9), (1.0, 0.78, 0.68, 0.72), ""),         # Major 6th
    ("m6", (0, 3, 7, 9), (1.0, 0.80, 0.68, 0.72), "m"),       # Minor 6th
    ("mMaj7", (0, 3, 7, 11), (1.0, 0.80, 0.68, 0.75), "m"),   # Minor-major 7th
]

# Krumhansl-Schmuckler key profiles
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], dtype=np.float64)
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], dtype=np.float64)


def build_chord_templates() -> Tuple[List[str], np.ndarray, Dict[str, Optional[str]]]:
    """Return (labels, L2-normalized template matrix [N, 12], simplified_fallback_map)."""
    labels: List[str] = []
    vectors: List[np.ndarray] = []
    simple_map: Dict[str, Optional[str]] = {}

    for root_pc, root_name in enumerate(SHARP_NOTES):
        for suffix, intervals, weights, base_suffix in CHORD_QUALITIES:
            vec = np.zeros(12, dtype=np.float64)
            for iv, w in zip(intervals, weights):
                vec[(root_pc + iv) % 12] = w
            norm = np.linalg.norm(vec)
            if norm > 0:
                vec /= norm
            label = f"{root_name}{suffix}"
            labels.append(label)
            vectors.append(vec)
            simple_map[label] = f"{root_name}{base_suffix}" if base_suffix is not None else None

    return labels, np.vstack(vectors), simple_map


def estimate_key_from_chroma(chroma_mean: np.ndarray) -> Tuple[str, float]:
    """Estimate musical key (e.g. 'C' or 'Am') and correlation confidence using Krumhansl-Schmuckler."""
    if np.sum(chroma_mean) <= 1e-8:
        return "C", 0.0

    best_key = "C"
    best_corr = -1.0
    second_corr = -1.0

    for root_pc in range(12):
        maj_rot = np.roll(MAJOR_PROFILE, root_pc)
        min_rot = np.roll(MINOR_PROFILE, root_pc)

        corr_maj = float(np.corrcoef(chroma_mean, maj_rot)[0, 1])
        corr_min = float(np.corrcoef(chroma_mean, min_rot)[0, 1])

        for candidate_name, corr in [(SHARP_NOTES[root_pc], corr_maj), (f"{SHARP_NOTES[root_pc]}m", corr_min)]:
            if np.isnan(corr):
                continue
            if corr > best_corr:
                second_corr = best_corr
                best_corr = corr
                best_key = candidate_name
            elif corr > second_corr:
                second_corr = corr

    # Confidence in [0, 1] combining absolute correlation and separation from runner-up
    confidence = max(0.0, min(1.0, 0.5 * (best_corr + 1.0) * 0.7 + max(0.0, best_corr - second_corr) * 1.5))
    return best_key, round(confidence, 3)


_CHORD_RE = re.compile(r"^([A-G](?:#|b)?)(.*?)(?:/([A-G](?:#|b)?))?$")


def transpose_chord(chord_name: str, semitones: int, prefer_flats: bool = False) -> str:
    """Transpose a chord symbol (including slash bass note) by `semitones`."""
    if not chord_name or chord_name in {"N", "NC", "X"} or semitones % 12 == 0:
        return chord_name

    match = _CHORD_RE.match(chord_name.strip())
    if not match:
        return chord_name

    root, quality, bass = match.groups()
    if root not in NOTE_TO_PC:
        return chord_name

    palette = FLAT_NOTES if prefer_flats else SHARP_NOTES
    new_root = palette[(NOTE_TO_PC[root] + semitones) % 12]
    if bass and bass in NOTE_TO_PC:
        new_bass = palette[(NOTE_TO_PC[bass] + semitones) % 12]
        return f"{new_root}{quality}/{new_bass}"
    return f"{new_root}{quality}"


def transpose_key(key_name: str, semitones: int) -> str:
    """Transpose a key signature such as 'Am' or 'F#' by `semitones`."""
    if not key_name:
        return "C"
    is_minor = key_name.endswith("m") and not key_name.endswith("dim")
    root = key_name[:-1] if is_minor else key_name
    if root not in NOTE_TO_PC:
        return key_name
    new_pc = (NOTE_TO_PC[root] + semitones) % 12
    # Choose natural spelling if possible, otherwise sharp/flat
    sharp = SHARP_NOTES[new_pc]
    flat = FLAT_NOTES[new_pc]
    candidate_flat = f"{flat}m" if is_minor else flat
    chosen = flat if candidate_flat in FLAT_KEYS else sharp
    return f"{chosen}m" if is_minor else chosen


def harte_to_display(harte_label: str) -> str:
    """Convert Harte notation (e.g., 'C:maj', 'A:min7', 'G:7') to musician-friendly display ('C', 'Am7', 'G7')."""
    if not harte_label or harte_label in {"N", "X"}:
        return harte_label
    if ":" not in harte_label:
        return harte_label
    root, rest = harte_label.split(":", 1)
    bass = ""
    if "/" in rest:
        qual, bass_part = rest.split("/", 1)
        bass = f"/{bass_part}"
    else:
        qual = rest

    mapping = {
        "maj": "",
        "min": "m",
        "7": "7",
        "maj7": "maj7",
        "min7": "m7",
        "dim": "dim",
        "dim7": "dim7",
        "hdim7": "m7b5",
        "aug": "aug",
        "sus2": "sus2",
        "sus4": "sus4",
        "maj6": "6",
        "6": "6",
        "min6": "m6",
        "minmaj7": "mMaj7",
    }
    return f"{root}{mapping.get(qual, qual)}{bass}"
