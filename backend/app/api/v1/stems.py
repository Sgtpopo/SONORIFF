"""Stem separation trigger, listing, and stem audio streaming/download endpoints."""

import json
from pathlib import Path
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.v1.songs import get_owned_song, stream_file_with_range
from app.auth import get_current_user
from app.database import get_db
from app.jobs import enqueue_job, get_stem_provider, run_stem_separation_job
from app.models import AnalysisJob, StemAsset, User
from app.schemas import JobResponse, SeparateRequest, StemAssetResponse

router = APIRouter(prefix="/songs/{song_id}", tags=["stems"])


@router.post("/separate", response_model=JobResponse, status_code=status.HTTP_202_ACCEPTED)
def start_separation(
    song_id: str,
    payload: SeparateRequest = SeparateRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    provider = get_stem_provider(payload.provider)

    job = AnalysisJob(
        song_id=song.id,
        user_id=current_user.id,
        job_type="stem_separation",
        model_name=f"{provider.name}:{payload.mode}",
        model_version="1.0.0",
        status="queued",
        progress=0,
        stage_message=f"Queued for {payload.mode} separation ({provider.name})",
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    enqueue_job(run_stem_separation_job, job.id, song.id, payload.mode, payload.provider)
    return JobResponse.model_validate(job)


@router.get("/stems", response_model=List[StemAssetResponse])
def list_stems(
    song_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    stems = db.query(StemAsset).filter(StemAsset.song_id == song.id).all()
    order = {"vocals": 0, "drums": 1, "bass": 2, "guitar": 3, "piano": 4, "other": 5}
    stems.sort(key=lambda s: order.get(s.instrument_name, 99))

    return [
        StemAssetResponse(
            id=s.id,
            song_id=s.song_id,
            instrument_name=s.instrument_name,
            model_name=s.model_name,
            is_experimental=s.is_experimental,
            duration=s.duration,
            sample_rate=s.sample_rate,
            waveform_peaks=json.loads(s.waveform_peaks_json) if s.waveform_peaks_json else [],
            processing_status=s.processing_status,
            created_at=s.created_at,
        )
        for s in stems
    ]


@router.get("/stems/{stem_id}/audio")
def stream_stem_audio(
    song_id: str,
    stem_id: str,
    request: Request,
    download: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    stem = db.query(StemAsset).filter(StemAsset.id == stem_id, StemAsset.song_id == song.id).first()
    if not stem:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stem asset not found.")
    dl_name = f"{song.title}-{stem.instrument_name}.wav" if download else None
    return stream_file_with_range(Path(stem.file_path), request, media_type="audio/wav", download_name=dl_name)
