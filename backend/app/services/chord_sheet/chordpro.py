"""ChordPro (.pro) parser, serializer, and auto-generator from detected chords."""

import re
from typing import Dict, List, Tuple

from app.services.chord_recognition.music_theory import FLAT_KEYS, transpose_chord, transpose_key


_DIRECTIVE_RE = re.compile(r"^\{([a-zA-Z_]+)(?::\s*(.*?))?\}$")
_INLINE_CHORD_RE = re.compile(r"\[([^\]]+)\]")


def generate_chordpro_from_analysis(
    title: str,
    artist: str,
    key: str,
    bpm: float,
    chords: List[dict],
    sections: List[dict],
) -> str:
    """Create a clean ChordPro chart grouped by detected musical sections."""
    lines: List[str] = [
        f"{{title: {title}}}",
        f"{{artist: {artist or 'Unknown Artist'}}}",
        f"{{key: {key or 'C'}}}",
        f"{{tempo: {int(round(bpm or 120))}}}",
        "{capo: 0}",
        "",
    ]

    if not sections:
        sections = [{"section_name": "Main", "start_time": 0.0, "end_time": 1e9}]

    for sec in sections:
        sec_name = sec["section_name"].strip()
        s_start = float(sec["start_time"])
        s_end = float(sec["end_time"])

        sec_chords = [
            c["chord_name"]
            for c in chords
            if c["chord_name"] not in {"N", "X"} and float(c["start_time"]) >= s_start - 0.1 and float(c["start_time"]) < s_end - 0.05
        ]
        if not sec_chords:
            continue

        lower = sec_name.lower()
        if "verse" in lower:
            lines.append(f"{{comment: {sec_name}}}")
            lines.append("{start_of_verse}")
            end_tag = "{end_of_verse}"
        elif "chorus" in lower:
            lines.append(f"{{comment: {sec_name}}}")
            lines.append("{start_of_chorus}")
            end_tag = "{end_of_chorus}"
        else:
            lines.append(f"{{comment: {sec_name}}}")
            end_tag = None

        # Group 4 chords per line for clean readability
        for i in range(0, len(sec_chords), 4):
            chunk = sec_chords[i : i + 4]
            lines.append("  ".join(f"[{c}]" for c in chunk))

        if end_tag:
            lines.append(end_tag)
        lines.append("")

    return "\n".join(lines).strip() + "\n"


def parse_chordpro_metadata(chordpro_text: str) -> Dict[str, str]:
    meta: Dict[str, str] = {}
    for raw_line in chordpro_text.splitlines():
        line = raw_line.strip()
        m = _DIRECTIVE_RE.match(line)
        if m:
            key = m.group(1).lower()
            val = (m.group(2) or "").strip()
            meta[key] = val
    return meta


def transpose_chordpro(chordpro_text: str, semitones: int, capo: int = 0) -> Tuple[str, str]:
    """
    Return (transposed_chordpro, display_key).
    If capo > 0, displayed chord shapes are shifted down by capo semitones relative to sounding key.
    """
    meta = parse_chordpro_metadata(chordpro_text)
    orig_key = meta.get("key", "C")
    sounding_key = transpose_key(orig_key, semitones)
    shape_shift = semitones - capo
    prefer_flats = sounding_key in FLAT_KEYS

    out_lines: List[str] = []
    for raw_line in chordpro_text.splitlines():
        stripped = raw_line.strip()
        m = _DIRECTIVE_RE.match(stripped)
        if m:
            d_key = m.group(1).lower()
            if d_key == "key":
                out_lines.append(f"{{key: {sounding_key}}}")
            elif d_key == "capo":
                out_lines.append(f"{{capo: {capo}}}")
            else:
                out_lines.append(raw_line)
            continue

        def _repl(match: re.Match) -> str:
            return f"[{transpose_chord(match.group(1), shape_shift, prefer_flats=prefer_flats)}]"

        out_lines.append(_INLINE_CHORD_RE.sub(_repl, raw_line))

    return "\n".join(out_lines), sounding_key


def chordpro_to_aligned_lines(chordpro_text: str, show_lyrics: bool = True) -> List[Dict[str, str]]:
    """
    Convert ChordPro into structured display blocks:
    { "type": "section"|"pair", "label"?: str, "chords"?: str, "lyrics"?: str }
    Preserves exact character column alignment for chords above lyrics.
    """
    blocks: List[Dict[str, str]] = []
    for raw_line in chordpro_text.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            blocks.append({"type": "spacer"})
            continue

        m = _DIRECTIVE_RE.match(stripped)
        if m:
            d_key = m.group(1).lower()
            d_val = (m.group(2) or "").strip()
            if d_key in {"comment", "c"} and d_val:
                blocks.append({"type": "section", "label": d_val})
            elif d_key in {"start_of_chorus", "soc"}:
                blocks.append({"type": "section", "label": d_val or "Chorus"})
            elif d_key in {"start_of_verse", "sov"} and d_val:
                blocks.append({"type": "section", "label": d_val})
            elif d_key in {"start_of_bridge", "sob"}:
                blocks.append({"type": "section", "label": d_val or "Bridge"})
            continue

        # Parse inline [Chord] tokens and compute character positions in lyric line
        chord_line_chars: List[str] = []
        lyric_chars: List[str] = []
        idx = 0
        lyric_col = 0
        next_chord_col = 0

        while idx < len(raw_line):
            if raw_line[idx] == "[":
                end = raw_line.find("]", idx + 1)
                if end != -1:
                    chord = raw_line[idx + 1 : end]
                    target_col = max(lyric_col, next_chord_col)
                    while len(chord_line_chars) < target_col:
                        chord_line_chars.append(" ")
                    chord_line_chars.extend(list(chord))
                    next_chord_col = len(chord_line_chars) + 2
                    idx = end + 1
                    continue
            ch = raw_line[idx]
            lyric_chars.append(ch)
            lyric_col += 1
            idx += 1

        chord_str = "".join(chord_line_chars).rstrip()
        lyric_str = "".join(lyric_chars).rstrip()
        if not show_lyrics:
            lyric_str = ""
        blocks.append({"type": "pair", "chords": chord_str, "lyrics": lyric_str})

    return blocks
