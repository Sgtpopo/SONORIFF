"""Saved practice loops CRUD endpoints."""

from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.v1.songs import get_owned_song
from app.auth import get_current_user
from app.database import get_db
from app.models import PracticeLoop, User
from app.schemas import PracticeLoopCreateRequest, PracticeLoopResponse

router = APIRouter(prefix="/songs/{song_id}/loops", tags=["loops"])


@router.get("", response_model=List[PracticeLoopResponse])
def list_loops(
    song_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    loops = db.query(PracticeLoop).filter(PracticeLoop.song_id == song.id).order_by(PracticeLoop.created_at.asc()).all()
    return [PracticeLoopResponse.model_validate(lp) for lp in loops]


@router.post("", response_model=PracticeLoopResponse, status_code=status.HTTP_201_CREATED)
def create_loop(
    song_id: str,
    payload: PracticeLoopCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    if payload.end_time <= payload.start_time:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="end_time must be greater than start_time.")

    loop = PracticeLoop(
        song_id=song.id,
        loop_name=payload.loop_name.strip(),
        start_time=round(payload.start_time, 3),
        end_time=round(payload.end_time, 3),
    )
    db.add(loop)
    db.commit()
    db.refresh(loop)
    return PracticeLoopResponse.model_validate(loop)


@router.delete("/{loop_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_loop(
    song_id: str,
    loop_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    loop = db.query(PracticeLoop).filter(PracticeLoop.id == loop_id, PracticeLoop.song_id == song.id).first()
    if not loop:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Practice loop not found.")
    db.delete(loop)
    db.commit()
