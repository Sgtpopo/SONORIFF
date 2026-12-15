"""Analysis trigger and results retrieval endpoints."""

import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.v1.songs import get_owned_song
from app.auth import get_current_user
from app.database import get_db
from app.jobs import enqueue_job, get_chord_analyzer, run_chord_analysis_job
from app.models import AnalysisJob, ChordEvent, SongAnalysis, SongSection, StemAsset, User
from app.schemas import (
    AnalyzeRequest,
    ChordEventResponse,
    JobResponse,
    SectionsUpdateRequest,
    SongAnalysisResponse,
    SongSectionResponse,
)

router = APIRouter(prefix="/songs/{song_id}", tags=["analysis"])


@router.post("/analyze", response_model=JobResponse, status_code=status.HTTP_202_ACCEPTED)
def start_analysis(
    song_id: str,
    payload: Optional[AnalyzeRequest] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    stem_id = payload.stem_id if payload else None
    analyzer_name = payload.analyzer if payload else None

    if stem_id:
        stem = db.query(StemAsset).filter(StemAsset.id == stem_id, StemAsset.song_id == song.id).first()
        if not stem:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stem not found.")

    analyzer = get_chord_analyzer(analyzer_name)
    job = AnalysisJob(
        song_id=song.id,
        user_id=current_user.id,
        job_type="stem_chord_analysis" if stem_id else "chord_analysis",
        model_name=analyzer.name,
        model_version=analyzer.version,
        status="queued",
        progress=0,
        stage_message="Queued for chord and beat analysis",
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    enqueue_job(run_chord_analysis_job, job.id, song.id, stem_id, analyzer_name)
    return JobResponse.model_validate(job)


@router.get("/analysis", response_model=SongAnalysisResponse)
def get_analysis(
    song_id: str,
    stem_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    q = db.query(SongAnalysis).filter(SongAnalysis.song_id == song.id)
    if stem_id:
        q = q.filter(SongAnalysis.source_stem_id == stem_id)
    else:
        q = q.filter(SongAnalysis.source_stem_id.is_(None))
    analysis = q.first()

    if not analysis:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analysis has not been run for this song yet.")

    chord_q = db.query(ChordEvent).filter(ChordEvent.song_id == song.id)
    if stem_id:
        chord_q = chord_q.filter(ChordEvent.source_stem_id == stem_id)
    else:
        chord_q = chord_q.filter(ChordEvent.source_stem_id.is_(None))
    chords = chord_q.order_by(ChordEvent.start_time.asc()).all()

    sections = db.query(SongSection).filter(SongSection.song_id == song.id).order_by(SongSection.start_time.asc()).all()

    return SongAnalysisResponse(
        id=analysis.id,
        song_id=analysis.song_id,
        source_stem_id=analysis.source_stem_id,
        detected_key=analysis.detected_key,
        key_confidence=analysis.key_confidence,
        bpm=analysis.bpm,
        time_signature=analysis.time_signature,
        beats=json.loads(analysis.beats_json) if analysis.beats_json else [],
        downbeats=json.loads(analysis.downbeats_json) if analysis.downbeats_json else [],
        bars=json.loads(analysis.bars_json) if analysis.bars_json else [],
        analyzer_name=analysis.analyzer_name,
        analysis_version=analysis.analysis_version,
        chords=[ChordEventResponse.model_validate(c) for c in chords],
        sections=[SongSectionResponse.model_validate(s) for s in sections],
    )


@router.put("/sections", response_model=list[SongSectionResponse])
def update_sections(
    song_id: str,
    payload: SectionsUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    db.query(SongSection).filter(SongSection.song_id == song.id).delete()
    created = []
    for idx, item in enumerate(sorted(payload.sections, key=lambda x: x.start_time)):
        sec = SongSection(
            song_id=song.id,
            section_name=item.section_name.strip(),
            start_time=round(item.start_time, 3),
            end_time=round(item.end_time, 3),
            sort_order=idx,
        )
        db.add(sec)
        created.append(sec)
    db.commit()
    for s in created:
        db.refresh(s)
    return [SongSectionResponse.model_validate(s) for s in created]
