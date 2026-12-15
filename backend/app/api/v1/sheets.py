"""Chord sheet CRUD, ChordPro auto-generation/import, and PDF/TXT/ChordPro exports."""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.api.v1.songs import get_owned_song
from app.auth import get_current_user
from app.database import get_db
from app.models import ChordEvent, ChordSheet, Song, SongAnalysis, SongSection, User
from app.schemas import (
    ChordSheetImportRequest,
    ChordSheetResponse,
    ChordSheetUpdateRequest,
    ExportRequest,
)
from app.services.chord_sheet.chordpro import (
    generate_chordpro_from_analysis,
    parse_chordpro_metadata,
)
from app.services.chord_sheet.exporter import (
    export_chordpro_text,
    export_pdf_bytes,
    export_plain_txt,
)

router = APIRouter(prefix="/songs/{song_id}", tags=["sheets"])


def _get_or_create_sheet(song: Song, db: Session) -> ChordSheet:
    sheet = db.query(ChordSheet).filter(ChordSheet.song_id == song.id).first()
    if sheet:
        return sheet

    analysis = (
        db.query(SongAnalysis)
        .filter(SongAnalysis.song_id == song.id, SongAnalysis.source_stem_id.is_(None))
        .first()
    )
    chords = (
        db.query(ChordEvent)
        .filter(ChordEvent.song_id == song.id, ChordEvent.source_stem_id.is_(None))
        .order_by(ChordEvent.start_time.asc())
        .all()
    )
    sections = db.query(SongSection).filter(SongSection.song_id == song.id).order_by(SongSection.start_time.asc()).all()

    orig_key = analysis.detected_key if analysis else "C"
    bpm = analysis.bpm if analysis else 120.0
    chordpro_txt = generate_chordpro_from_analysis(
        title=song.title,
        artist=song.artist or "",
        key=orig_key,
        bpm=bpm,
        chords=[{"chord_name": c.chord_name, "start_time": c.start_time, "end_time": c.end_time} for c in chords],
        sections=[{"section_name": s.section_name, "start_time": s.start_time, "end_time": s.end_time} for s in sections],
    )

    sheet = ChordSheet(
        song_id=song.id,
        title=song.title,
        artist=song.artist,
        lyrics_content="",
        chordpro_content=chordpro_txt,
        original_key=orig_key,
        transposed_key=orig_key,
        capo=0,
        bpm=bpm,
    )
    db.add(sheet)
    db.commit()
    db.refresh(sheet)
    return sheet


@router.get("/sheet", response_model=ChordSheetResponse)
def get_sheet(
    song_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    sheet = _get_or_create_sheet(song, db)
    return ChordSheetResponse.model_validate(sheet)


@router.put("/sheet", response_model=ChordSheetResponse)
def update_sheet(
    song_id: str,
    payload: ChordSheetUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    sheet = _get_or_create_sheet(song, db)

    if payload.title is not None:
        sheet.title = payload.title.strip()
    if payload.artist is not None:
        sheet.artist = payload.artist.strip() or None
    if payload.lyrics_content is not None:
        sheet.lyrics_content = payload.lyrics_content
    if payload.chordpro_content is not None:
        sheet.chordpro_content = payload.chordpro_content
    if payload.transposed_key is not None:
        sheet.transposed_key = payload.transposed_key.strip()
    if payload.capo is not None:
        sheet.capo = payload.capo

    db.commit()
    db.refresh(sheet)
    return ChordSheetResponse.model_validate(sheet)


@router.post("/sheet/generate", response_model=ChordSheetResponse)
def regenerate_sheet(
    song_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    db.query(ChordSheet).filter(ChordSheet.song_id == song.id).delete()
    db.commit()
    sheet = _get_or_create_sheet(song, db)
    return ChordSheetResponse.model_validate(sheet)


@router.post("/sheet/import-chordpro", response_model=ChordSheetResponse)
def import_chordpro(
    song_id: str,
    payload: ChordSheetImportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    sheet = _get_or_create_sheet(song, db)
    meta = parse_chordpro_metadata(payload.chordpro_content)

    sheet.chordpro_content = payload.chordpro_content
    if meta.get("title"):
        sheet.title = meta["title"]
    if meta.get("artist"):
        sheet.artist = meta["artist"]
    if meta.get("key"):
        sheet.original_key = meta["key"]
        sheet.transposed_key = meta["key"]
    if meta.get("capo") and meta["capo"].isdigit():
        sheet.capo = max(0, min(11, int(meta["capo"])))
    if meta.get("tempo"):
        try:
            sheet.bpm = float(meta["tempo"])
        except ValueError:
            pass

    db.commit()
    db.refresh(sheet)
    return ChordSheetResponse.model_validate(sheet)


@router.post("/exports")
def export_sheet(
    song_id: str,
    payload: ExportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    sheet = _get_or_create_sheet(song, db)
    safe_stem = "".join(ch if ch.isalnum() or ch in "-_ " else "_" for ch in sheet.title).strip() or "chord_sheet"

    if payload.format == "chordpro":
        content = export_chordpro_text(sheet.chordpro_content, semitones=payload.semitones, capo=payload.capo)
        return Response(
            content=content,
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_stem}.pro"'},
        )

    if payload.format == "txt":
        content = export_plain_txt(
            sheet.chordpro_content,
            title=sheet.title,
            artist=sheet.artist or "",
            original_key=sheet.original_key,
            bpm=sheet.bpm,
            semitones=payload.semitones,
            capo=payload.capo,
            show_lyrics=payload.show_lyrics,
        )
        return Response(
            content=content,
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_stem}.txt"'},
        )

    if payload.format == "pdf":
        pdf_bytes = export_pdf_bytes(
            sheet.chordpro_content,
            title=sheet.title,
            artist=sheet.artist or "",
            original_key=sheet.original_key,
            bpm=sheet.bpm,
            options=payload.model_dump(),
        )
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{safe_stem}.pdf"'},
        )

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported export format.")
