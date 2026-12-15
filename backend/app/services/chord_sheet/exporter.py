"""Export ChordSheets to ChordPro (.pro), aligned plain text (.txt), and formatted PDF."""

from io import BytesIO
from typing import Dict

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape, portrait
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from app.services.chord_sheet.chordpro import (
    chordpro_to_aligned_lines,
    parse_chordpro_metadata,
    transpose_chordpro,
)


def export_chordpro_text(chordpro_content: str, semitones: int = 0, capo: int = 0) -> str:
    transposed, _ = transpose_chordpro(chordpro_content, semitones=semitones, capo=capo)
    return transposed


def export_plain_txt(
    chordpro_content: str,
    title: str,
    artist: str,
    original_key: str,
    bpm: float,
    semitones: int = 0,
    capo: int = 0,
    show_lyrics: bool = True,
) -> str:
    transposed, display_key = transpose_chordpro(chordpro_content, semitones=semitones, capo=capo)
    meta = parse_chordpro_metadata(transposed)
    blocks = chordpro_to_aligned_lines(transposed, show_lyrics=show_lyrics)

    header_lines = [
        f"{meta.get('title', title)} — {meta.get('artist', artist or 'Unknown Artist')}",
        f"Original Key: {original_key} | Selected Key: {display_key} | Capo: {capo} | BPM: {int(round(bpm))}",
        "=" * 64,
        "",
    ]

    body_lines = []
    for b in blocks:
        if b["type"] == "spacer":
            body_lines.append("")
        elif b["type"] == "section":
            body_lines.append(f"[{b['label']}]")
        elif b["type"] == "pair":
            if b.get("chords"):
                body_lines.append(b["chords"])
            if b.get("lyrics"):
                body_lines.append(b["lyrics"])

    return "\n".join(header_lines + body_lines).strip() + "\n"


def export_pdf_bytes(
    chordpro_content: str,
    title: str,
    artist: str,
    original_key: str,
    bpm: float,
    options: Dict,
) -> bytes:
    semitones = int(options.get("semitones", 0))
    capo = int(options.get("capo", 0))
    orient = options.get("orientation", "portrait")
    font_size = int(options.get("font_size", 11))
    show_lyrics = bool(options.get("show_lyrics", True))
    compact = bool(options.get("compact", False))

    transposed, display_key = transpose_chordpro(chordpro_content, semitones=semitones, capo=capo)
    meta = parse_chordpro_metadata(transposed)
    blocks = chordpro_to_aligned_lines(transposed, show_lyrics=show_lyrics)

    pagesize = landscape(A4) if orient == "landscape" else portrait(A4)
    width, height = pagesize
    margin = 14 * mm if compact else 20 * mm

    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=pagesize)
    c.setTitle(f"{meta.get('title', title)} - SONORIFF Sheet")

    def _draw_header(y_pos: float) -> float:
        c.setFont("Helvetica-Bold", font_size + 7)
        c.setFillColor(colors.HexColor("#111827"))
        c.drawString(margin, y_pos, meta.get("title", title))
        y_pos -= (font_size + 9)

        c.setFont("Helvetica", font_size)
        c.setFillColor(colors.HexColor("#4B5563"))
        subtitle = (
            f"Artist: {meta.get('artist', artist or 'Unknown')}   |   "
            f"Key: {display_key} (Orig: {original_key})   |   "
            f"Capo: {capo}   |   BPM: {int(round(bpm))}"
        )
        c.drawString(margin, y_pos, subtitle)
        y_pos -= 8
        c.setStrokeColor(colors.HexColor("#D1D5DB"))
        c.line(margin, y_pos, width - margin, y_pos)
        return y_pos - (12 if compact else 18)

    y = _draw_header(height - margin)
    line_step = (font_size + 2) if compact else (font_size + 5)

    for b in blocks:
        if y < margin + 24:
            c.showPage()
            y = height - margin

        if b["type"] == "spacer":
            y -= line_step * 0.6
            continue

        if b["type"] == "section":
            y -= 4
            c.setFont("Helvetica-Bold", font_size + 1)
            c.setFillColor(colors.HexColor("#B45309"))
            c.drawString(margin, y, f"[{b['label']}]")
            y -= line_step * 1.15
            continue

        if b["type"] == "pair":
            if b.get("chords"):
                c.setFont("Courier-Bold", font_size)
                c.setFillColor(colors.HexColor("#1D4ED8"))
                c.drawString(margin, y, b["chords"])
                y -= line_step * 0.95
            if b.get("lyrics"):
                c.setFont("Courier", font_size)
                c.setFillColor(colors.HexColor("#111827"))
                c.drawString(margin, y, b["lyrics"])
                y -= line_step * 1.1

    c.save()
    return buf.getvalue()
