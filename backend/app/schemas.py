"""Pydantic request and response schemas for ChordAI API v1."""

from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


# --- Auth ---
class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=128)
    display_name: str = Field(default="Musician", min_length=1, max_length=120)


class LoginRequest(BaseModel):
    email: str
    password: str


class GoogleAuthRequest(BaseModel):
    credential: str = Field(min_length=10)


class UserResponse(BaseModel):
    id: str
    email: str
    display_name: str
    is_guest: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


# --- Songs ---
class SongUpdateRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    artist: Optional[str] = Field(default=None, max_length=255)


class YouTubeImportRequest(BaseModel):
    url: str = Field(min_length=5, max_length=500)
    title: Optional[str] = Field(default=None, max_length=255)
    artist: Optional[str] = Field(default=None, max_length=255)


class SongResponse(BaseModel):
    id: str
    user_id: str
    title: str
    artist: Optional[str]
    original_filename: str
    duration: float
    sample_rate: int
    channels: int
    file_format: str
    file_size_bytes: int
    waveform_peaks: List[float] = Field(default_factory=list)
    detected_key: Optional[str] = None
    bpm: Optional[float] = None
    analysis_status: str = "pending"
    separation_status: str = "pending"
    created_at: datetime
    updated_at: datetime


# --- Jobs ---
class JobResponse(BaseModel):
    id: str
    song_id: str
    job_type: str
    model_name: str
    model_version: str
    status: str
    progress: int
    stage_message: Optional[str]
    error_message: Optional[str]
    created_at: datetime
    completed_at: Optional[datetime]

    model_config = {"from_attributes": True}


# --- Analysis & Chords ---
class AnalyzeRequest(BaseModel):
    stem_id: Optional[str] = None
    analyzer: Optional[str] = None


class ChordEventResponse(BaseModel):
    id: str
    song_id: str
    source_stem_id: Optional[str]
    start_time: float
    end_time: float
    chord_name: str
    confidence: float
    beat_position: Optional[float]
    bar_position: Optional[int]
    manually_edited: bool
    sort_order: int

    model_config = {"from_attributes": True}


class ChordCreateRequest(BaseModel):
    start_time: float = Field(ge=0.0)
    end_time: float = Field(gt=0.0)
    chord_name: str = Field(min_length=1, max_length=32)
    source_stem_id: Optional[str] = None


class ChordUpdateRequest(BaseModel):
    chord_name: Optional[str] = Field(default=None, min_length=1, max_length=32)
    start_time: Optional[float] = Field(default=None, ge=0.0)
    end_time: Optional[float] = Field(default=None, gt=0.0)


class ChordSplitRequest(BaseModel):
    split_time: float = Field(gt=0.0)
    second_chord_name: Optional[str] = None


class ChordMergeRequest(BaseModel):
    target_chord_id: str


class SongSectionItem(BaseModel):
    id: Optional[str] = None
    section_name: str = Field(min_length=1, max_length=120)
    start_time: float = Field(ge=0.0)
    end_time: float = Field(gt=0.0)


class SectionsUpdateRequest(BaseModel):
    sections: List[SongSectionItem]


class SongSectionResponse(BaseModel):
    id: str
    song_id: str
    section_name: str
    start_time: float
    end_time: float
    sort_order: int

    model_config = {"from_attributes": True}


class SongAnalysisResponse(BaseModel):
    id: str
    song_id: str
    source_stem_id: Optional[str]
    detected_key: str
    key_confidence: float
    bpm: float
    time_signature: str
    beats: List[float]
    downbeats: List[float]
    bars: List[Dict[str, Any]]
    analyzer_name: str
    analysis_version: str
    chords: List[ChordEventResponse]
    sections: List[SongSectionResponse]


# --- Stems ---
class SeparateRequest(BaseModel):
    mode: str = Field(default="4stem", pattern="^(4stem|6stem)$")
    provider: str = Field(default="auto", pattern="^(auto|demucs|spectral|stemconsole)$")


class StemAssetResponse(BaseModel):
    id: str
    song_id: str
    instrument_name: str
    model_name: str
    is_experimental: bool
    duration: float
    sample_rate: int
    waveform_peaks: List[float] = Field(default_factory=list)
    processing_status: str
    created_at: datetime


# --- Chord Sheets & Exports ---
class ChordSheetUpdateRequest(BaseModel):
    title: Optional[str] = None
    artist: Optional[str] = None
    lyrics_content: Optional[str] = None
    chordpro_content: Optional[str] = None
    transposed_key: Optional[str] = None
    capo: Optional[int] = Field(default=None, ge=0, le=11)


class ChordSheetImportRequest(BaseModel):
    chordpro_content: str = Field(min_length=1)


class ChordSheetResponse(BaseModel):
    id: str
    song_id: str
    title: str
    artist: Optional[str]
    lyrics_content: str
    chordpro_content: str
    original_key: str
    transposed_key: str
    capo: int
    bpm: float
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ExportRequest(BaseModel):
    format: str = Field(pattern="^(pdf|txt|chordpro)$")
    semitones: int = Field(default=0, ge=-11, le=11)
    capo: int = Field(default=0, ge=0, le=11)
    orientation: str = Field(default="portrait", pattern="^(portrait|landscape)$")
    font_size: int = Field(default=11, ge=8, le=18)
    show_diagrams: bool = True
    show_lyrics: bool = True
    compact: bool = False


# --- Practice Loops ---
class PracticeLoopCreateRequest(BaseModel):
    loop_name: str = Field(min_length=1, max_length=120)
    start_time: float = Field(ge=0.0)
    end_time: float = Field(gt=0.0)


class PracticeLoopResponse(BaseModel):
    id: str
    song_id: str
    loop_name: str
    start_time: float
    end_time: float
    created_at: datetime

    model_config = {"from_attributes": True}


# --- YouTube Sessions ---
class YouTubeSessionUpsertRequest(BaseModel):
    title: str = Field(default="YouTube Song", min_length=1, max_length=255)
    chordpro_content: str = ""
    chords: List[Dict[str, Any]] = Field(default_factory=list)


class YouTubeSessionResponse(BaseModel):
    id: str
    video_id: str
    title: str
    chordpro_content: str
    chords: List[Dict[str, Any]]
    updated_at: datetime
