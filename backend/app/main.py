"""FastAPI application entry point for ChordAI."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import analysis, auth, chords, jobs, loops, sheets, songs, stems, youtube_sessions
from app.config import get_settings
from app.database import Base, SessionLocal, engine
from app.models import AnalysisJob
from app.services.audio_io import resolve_ffmpeg_executable
from app.services.stem_separation.demucs_provider import DemucsProvider
from app.services.stem_separation.stemconsole_provider import StemConsoleProvider


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Ensure database tables exist on startup (safe alongside Alembic)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        db.query(AnalysisJob).filter(AnalysisJob.status.in_(["queued", "processing"])).update(
            {
                "status": "failed",
                "error_message": "Analysis interrupted by server restart. Please click Re-analyze.",
            },
            synchronize_session=False,
        )
        db.commit()
    finally:
        db.close()
    yield


settings = get_settings()

app = FastAPI(
    title="SONORIFF API",
    version="1.0.0",
    description="SONORIFF — AI-Powered Music Chord Recognition, Instrument Separation & Interactive Chord Sheet Studio",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

API_V1 = "/api/v1"
app.include_router(auth.router, prefix=API_V1)
app.include_router(songs.router, prefix=API_V1)
app.include_router(analysis.router, prefix=API_V1)
app.include_router(chords.router, prefix=API_V1)
app.include_router(stems.router, prefix=API_V1)
app.include_router(sheets.router, prefix=API_V1)
app.include_router(loops.router, prefix=API_V1)
app.include_router(jobs.router, prefix=API_V1)
app.include_router(youtube_sessions.router, prefix=API_V1)


@app.get("/api/v1/health")
def health():
    return {"status": "ok", "service": "sonoriff-api"}


@app.get("/api/v1/system/capabilities")
def capabilities():
    demucs = DemucsProvider()
    stemconsole = StemConsoleProvider()
    return {
        "chord_analyzer": settings.chord_analyzer,
        "beat_tracker": settings.beat_tracker,
        "ffmpeg_available": resolve_ffmpeg_executable() is not None,
        "max_upload_mb": settings.max_upload_mb,
        "max_duration_seconds": settings.max_duration_seconds,
        "stem_providers": {
            "spectral": True,
            "demucs": demucs.is_available(),
            "stemconsole": stemconsole.is_available(),
        },
        "supported_formats": ["mp3", "wav", "flac", "m4a", "aac", "ogg"],
        "google_client_id": settings.google_client_id,
    }
