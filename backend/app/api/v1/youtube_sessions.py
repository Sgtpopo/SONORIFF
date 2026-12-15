"""Cloud-synced YouTube Live Chord Studio session endpoints."""

import json
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import User, YouTubeSession
from app.schemas import YouTubeSessionResponse, YouTubeSessionUpsertRequest

router = APIRouter(prefix="/youtube-sessions", tags=["youtube-sessions"])


def _to_response(sess: YouTubeSession) -> YouTubeSessionResponse:
    try:
        chords = json.loads(sess.chords_json) if sess.chords_json else []
    except json.JSONDecodeError:
        chords = []
    return YouTubeSessionResponse(
        id=sess.id,
        video_id=sess.video_id,
        title=sess.title,
        chordpro_content=sess.chordpro_content,
        chords=chords,
        updated_at=sess.updated_at,
    )


@router.get("", response_model=List[YouTubeSessionResponse])
def list_youtube_sessions(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(YouTubeSession)
        .filter(YouTubeSession.user_id == current_user.id)
        .order_by(YouTubeSession.updated_at.desc())
        .all()
    )
    return [_to_response(r) for r in rows]


@router.get("/{video_id}", response_model=YouTubeSessionResponse)
def get_youtube_session(
    video_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = (
        db.query(YouTubeSession)
        .filter(YouTubeSession.user_id == current_user.id, YouTubeSession.video_id == video_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="YouTube session not found.")
    return _to_response(row)


@router.put("/{video_id}", response_model=YouTubeSessionResponse)
def upsert_youtube_session(
    video_id: str,
    payload: YouTubeSessionUpsertRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = (
        db.query(YouTubeSession)
        .filter(YouTubeSession.user_id == current_user.id, YouTubeSession.video_id == video_id)
        .first()
    )
    chords_serialized = json.dumps(payload.chords)
    if row:
        row.title = payload.title.strip() or "YouTube Song"
        row.chordpro_content = payload.chordpro_content
        row.chords_json = chords_serialized
    else:
        row = YouTubeSession(
            user_id=current_user.id,
            video_id=video_id,
            title=payload.title.strip() or "YouTube Song",
            chordpro_content=payload.chordpro_content,
            chords_json=chords_serialized,
        )
        db.add(row)
    db.commit()
    db.refresh(row)
    return _to_response(row)


@router.delete("/{video_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_youtube_session(
    video_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = (
        db.query(YouTubeSession)
        .filter(YouTubeSession.user_id == current_user.id, YouTubeSession.video_id == video_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="YouTube session not found.")
    db.delete(row)
    db.commit()
    return None
