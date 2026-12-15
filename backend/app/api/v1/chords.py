"""Manual chord editing endpoints (add, edit, split, merge, delete)."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.v1.songs import get_owned_song
from app.auth import get_current_user
from app.database import get_db
from app.models import ChordEvent, User
from app.schemas import (
    ChordCreateRequest,
    ChordEventResponse,
    ChordMergeRequest,
    ChordSplitRequest,
    ChordUpdateRequest,
)

router = APIRouter(prefix="/songs/{song_id}/chords", tags=["chords"])


@router.post("", response_model=ChordEventResponse, status_code=status.HTTP_201_CREATED)
def create_chord(
    song_id: str,
    payload: ChordCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    if payload.end_time <= payload.start_time:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="end_time must be greater than start_time.")

    chord = ChordEvent(
        song_id=song.id,
        source_stem_id=payload.source_stem_id,
        start_time=round(payload.start_time, 3),
        end_time=round(payload.end_time, 3),
        chord_name=payload.chord_name.strip(),
        confidence=1.0,
        manually_edited=True,
        sort_order=9999,
    )
    db.add(chord)
    db.commit()
    db.refresh(chord)
    return ChordEventResponse.model_validate(chord)


@router.patch("/{chord_id}", response_model=ChordEventResponse)
def update_chord(
    song_id: str,
    chord_id: str,
    payload: ChordUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    chord = db.query(ChordEvent).filter(ChordEvent.id == chord_id, ChordEvent.song_id == song.id).first()
    if not chord:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chord event not found.")

    if payload.chord_name is not None:
        chord.chord_name = payload.chord_name.strip()
    if payload.start_time is not None:
        chord.start_time = round(payload.start_time, 3)
    if payload.end_time is not None:
        chord.end_time = round(payload.end_time, 3)

    if chord.end_time <= chord.start_time:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="end_time must be greater than start_time.")

    chord.manually_edited = True
    chord.confidence = 1.0
    db.commit()
    db.refresh(chord)
    return ChordEventResponse.model_validate(chord)


@router.post("/{chord_id}/split", response_model=list[ChordEventResponse])
def split_chord(
    song_id: str,
    chord_id: str,
    payload: ChordSplitRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    chord = db.query(ChordEvent).filter(ChordEvent.id == chord_id, ChordEvent.song_id == song.id).first()
    if not chord:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chord event not found.")

    split_t = round(payload.split_time, 3)
    if split_t <= chord.start_time + 0.05 or split_t >= chord.end_time - 0.05:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="split_time must fall strictly inside the chord's start and end timestamps.",
        )

    orig_end = chord.end_time
    chord.end_time = split_t
    chord.manually_edited = True

    second = ChordEvent(
        song_id=song.id,
        source_stem_id=chord.source_stem_id,
        start_time=split_t,
        end_time=orig_end,
        chord_name=(payload.second_chord_name or chord.chord_name).strip(),
        confidence=1.0 if payload.second_chord_name else chord.confidence,
        manually_edited=True,
        sort_order=chord.sort_order + 1,
    )
    db.add(second)
    db.commit()
    db.refresh(chord)
    db.refresh(second)
    return [ChordEventResponse.model_validate(chord), ChordEventResponse.model_validate(second)]


@router.post("/{chord_id}/merge", response_model=ChordEventResponse)
def merge_chord(
    song_id: str,
    chord_id: str,
    payload: ChordMergeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    c1 = db.query(ChordEvent).filter(ChordEvent.id == chord_id, ChordEvent.song_id == song.id).first()
    c2 = db.query(ChordEvent).filter(ChordEvent.id == payload.target_chord_id, ChordEvent.song_id == song.id).first()
    if not c1 or not c2:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chord event not found.")
    if c1.id == c2.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot merge a chord with itself.")

    c1.start_time = min(c1.start_time, c2.start_time)
    c1.end_time = max(c1.end_time, c2.end_time)
    c1.manually_edited = True
    c1.confidence = 1.0
    db.delete(c2)
    db.commit()
    db.refresh(c1)
    return ChordEventResponse.model_validate(c1)


@router.delete("/{chord_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_chord(
    song_id: str,
    chord_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    chord = db.query(ChordEvent).filter(ChordEvent.id == chord_id, ChordEvent.song_id == song.id).first()
    if not chord:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chord event not found.")
    db.delete(chord)
    db.commit()
