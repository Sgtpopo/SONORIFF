"""Relational database models for ChordAI."""

import uuid
from datetime import datetime, timezone
from typing import List, Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), default="Musician", nullable=False)
    is_guest: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    songs: Mapped[List["Song"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    youtube_sessions: Mapped[List["YouTubeSession"]] = relationship(back_populates="user", cascade="all, delete-orphan")


class Song(Base):
    __tablename__ = "songs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    artist: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    duration: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    sample_rate: Mapped[int] = mapped_column(Integer, default=44100, nullable=False)
    channels: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    file_format: Mapped[str] = mapped_column(String(32), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    original_audio_path: Mapped[str] = mapped_column(String(512), nullable=False)
    normalized_wav_path: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    waveform_peaks_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="songs")
    jobs: Mapped[List["AnalysisJob"]] = relationship(back_populates="song", cascade="all, delete-orphan")
    analyses: Mapped[List["SongAnalysis"]] = relationship(back_populates="song", cascade="all, delete-orphan")
    chords: Mapped[List["ChordEvent"]] = relationship(back_populates="song", cascade="all, delete-orphan", order_by="ChordEvent.start_time")
    sections: Mapped[List["SongSection"]] = relationship(back_populates="song", cascade="all, delete-orphan", order_by="SongSection.start_time")
    stems: Mapped[List["StemAsset"]] = relationship(back_populates="song", cascade="all, delete-orphan")
    chord_sheets: Mapped[List["ChordSheet"]] = relationship(back_populates="song", cascade="all, delete-orphan")
    loops: Mapped[List["PracticeLoop"]] = relationship(back_populates="song", cascade="all, delete-orphan")


class AnalysisJob(Base):
    __tablename__ = "analysis_jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    job_type: Mapped[str] = mapped_column(String(64), nullable=False)  # chord_analysis | stem_separation | stem_chord_analysis
    model_name: Mapped[str] = mapped_column(String(120), nullable=False)
    model_version: Mapped[str] = mapped_column(String(64), default="1.0.0", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="queued", nullable=False)  # queued | processing | completed | failed | cancelled
    progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage_message: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    song: Mapped["Song"] = relationship(back_populates="jobs")


class StemAsset(Base):
    __tablename__ = "stem_assets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    instrument_name: Mapped[str] = mapped_column(String(64), nullable=False)
    model_name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_experimental: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    duration: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    sample_rate: Mapped[int] = mapped_column(Integer, default=44100, nullable=False)
    waveform_peaks_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    processing_status: Mapped[str] = mapped_column(String(32), default="ready", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    song: Mapped["Song"] = relationship(back_populates="stems")


class SongAnalysis(Base):
    __tablename__ = "song_analyses"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    source_stem_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey("stem_assets.id", ondelete="CASCADE"), nullable=True)
    detected_key: Mapped[str] = mapped_column(String(32), default="C", nullable=False)
    key_confidence: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    bpm: Mapped[float] = mapped_column(Float, default=120.0, nullable=False)
    time_signature: Mapped[str] = mapped_column(String(16), default="4/4", nullable=False)
    beats_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    downbeats_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    bars_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    analyzer_name: Mapped[str] = mapped_column(String(120), default="harmonic_hmm", nullable=False)
    analysis_version: Mapped[str] = mapped_column(String(32), default="1.0.0", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    song: Mapped["Song"] = relationship(back_populates="analyses")


class ChordEvent(Base):
    __tablename__ = "chord_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    source_stem_id: Mapped[Optional[str]] = mapped_column(String(36), ForeignKey("stem_assets.id", ondelete="CASCADE"), nullable=True)
    start_time: Mapped[float] = mapped_column(Float, nullable=False)
    end_time: Mapped[float] = mapped_column(Float, nullable=False)
    chord_name: Mapped[str] = mapped_column(String(32), nullable=False)
    confidence: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    beat_position: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    bar_position: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    manually_edited: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    song: Mapped["Song"] = relationship(back_populates="chords")


class SongSection(Base):
    __tablename__ = "song_sections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    section_name: Mapped[str] = mapped_column(String(120), nullable=False)
    start_time: Mapped[float] = mapped_column(Float, nullable=False)
    end_time: Mapped[float] = mapped_column(Float, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    song: Mapped["Song"] = relationship(back_populates="sections")


class ChordSheet(Base):
    __tablename__ = "chord_sheets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    artist: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    lyrics_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    chordpro_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    original_key: Mapped[str] = mapped_column(String(32), default="C", nullable=False)
    transposed_key: Mapped[str] = mapped_column(String(32), default="C", nullable=False)
    capo: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    bpm: Mapped[float] = mapped_column(Float, default=120.0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    song: Mapped["Song"] = relationship(back_populates="chord_sheets")


class PracticeLoop(Base):
    __tablename__ = "practice_loops"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    song_id: Mapped[str] = mapped_column(String(36), ForeignKey("songs.id", ondelete="CASCADE"), index=True, nullable=False)
    loop_name: Mapped[str] = mapped_column(String(120), nullable=False)
    start_time: Mapped[float] = mapped_column(Float, nullable=False)
    end_time: Mapped[float] = mapped_column(Float, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    song: Mapped["Song"] = relationship(back_populates="loops")


class YouTubeSession(Base):
    __tablename__ = "youtube_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    video_id: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(255), default="YouTube Song", nullable=False)
    chordpro_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    chords_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="youtube_sessions")
