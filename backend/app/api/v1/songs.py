"""Song upload, library, metadata update, deletion, and HTTP Range audio streaming."""

import json
import mimetypes
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.config import get_settings
from app.database import get_db
from app.models import AnalysisJob, Song, SongAnalysis, StemAsset, User
from app.schemas import SongResponse, SongUpdateRequest, YouTubeImportRequest
from app.services.audio_io import AudioValidationError, resolve_ffmpeg_executable, validate_and_decode_audio
from app.storage import delete_song_files, get_song_dir

router = APIRouter(prefix="/songs", tags=["songs"])


def _song_to_response(song: Song, db: Session) -> SongResponse:
    analysis = (
        db.query(SongAnalysis)
        .filter(SongAnalysis.song_id == song.id, SongAnalysis.source_stem_id.is_(None))
        .first()
    )
    latest_analysis_job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.song_id == song.id, AnalysisJob.job_type == "chord_analysis")
        .order_by(AnalysisJob.created_at.desc())
        .first()
    )
    latest_sep_job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.song_id == song.id, AnalysisJob.job_type == "stem_separation")
        .order_by(AnalysisJob.created_at.desc())
        .first()
    )
    stem_count = db.query(StemAsset).filter(StemAsset.song_id == song.id).count()

    analysis_status = latest_analysis_job.status if latest_analysis_job else ("completed" if analysis else "pending")
    separation_status = latest_sep_job.status if latest_sep_job else ("completed" if stem_count > 0 else "pending")
    peaks = json.loads(song.waveform_peaks_json) if song.waveform_peaks_json else []

    return SongResponse(
        id=song.id,
        user_id=song.user_id,
        title=song.title,
        artist=song.artist,
        original_filename=song.original_filename,
        duration=song.duration,
        sample_rate=song.sample_rate,
        channels=song.channels,
        file_format=song.file_format,
        file_size_bytes=song.file_size_bytes,
        waveform_peaks=peaks,
        detected_key=analysis.detected_key if analysis else None,
        bpm=analysis.bpm if analysis else None,
        analysis_status=analysis_status,
        separation_status=separation_status,
        created_at=song.created_at,
        updated_at=song.updated_at,
    )


def get_owned_song(song_id: str, user: User, db: Session) -> Song:
    song = db.query(Song).filter(Song.id == song_id, Song.user_id == user.id).first()
    if not song:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Song not found.")
    return song


def stream_file_with_range(file_path: Path, request: Request, media_type: str, download_name: Optional[str] = None):
    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio file not found on disk.")

    file_size = file_path.stat().st_size
    range_header = request.headers.get("range")

    headers = {"Accept-Ranges": "bytes"}
    if download_name:
        headers["Content-Disposition"] = f'attachment; filename="{download_name}"'

    if not range_header:
        return FileResponse(path=str(file_path), media_type=media_type, headers=headers)

    try:
        unit, rng = range_header.strip().split("=", 1)
        if unit != "bytes":
            raise ValueError("Unsupported range unit")
        start_str, end_str = rng.split("-", 1)
        start = int(start_str) if start_str else 0
        end = int(end_str) if end_str else file_size - 1
        end = min(end, file_size - 1)
        if start > end or start >= file_size:
            raise ValueError("Invalid range")
    except Exception:
        raise HTTPException(status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE, detail="Invalid Range header")

    chunk_size = (end - start) + 1

    def _iter_file():
        with open(file_path, "rb") as f:
            f.seek(start)
            remaining = chunk_size
            while remaining > 0:
                data = f.read(min(65536, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    headers["Content-Length"] = str(chunk_size)
    return StreamingResponse(_iter_file(), status_code=206, media_type=media_type, headers=headers)


@router.post("", response_model=SongResponse, status_code=status.HTTP_201_CREATED)
async def upload_song(
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    artist: Optional[str] = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    song_id = str(uuid.uuid4())
    song_dir = get_song_dir(current_user.id, song_id)

    orig_name = Path(file.filename or "audio.wav").name
    safe_ext = Path(orig_name).suffix.lower() or ".bin"
    raw_path = song_dir / f"original{safe_ext}"
    norm_path = song_dir / "normalized_22k.wav"

    # Stream upload to disk while enforcing size limit
    total_bytes = 0
    try:
        with open(raw_path, "wb") as out:
            while True:
                chunk = await file.read(1024 * 512)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > settings.max_upload_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds maximum upload size of {settings.max_upload_mb} MB.",
                    )
                out.write(chunk)

        meta = validate_and_decode_audio(raw_path, norm_path, settings.max_duration_seconds)
    except HTTPException:
        delete_song_files(current_user.id, song_id)
        raise
    except AudioValidationError as exc:
        delete_song_files(current_user.id, song_id)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception as exc:
        delete_song_files(current_user.id, song_id)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Upload processing error: {exc}")

    clean_title = (title or Path(orig_name).stem or "Untitled Song").strip()[:255]
    clean_artist = artist.strip()[:255] if artist else None

    song = Song(
        id=song_id,
        user_id=current_user.id,
        title=clean_title,
        artist=clean_artist,
        original_filename=orig_name,
        duration=meta.duration,
        sample_rate=meta.sample_rate,
        channels=meta.channels,
        file_format=meta.file_format,
        file_size_bytes=total_bytes,
        original_audio_path=str(raw_path),
        normalized_wav_path=str(norm_path),
        waveform_peaks_json=json.dumps(meta.waveform_peaks),
    )
    db.add(song)
    db.commit()
    db.refresh(song)
    return _song_to_response(song, db)


@router.post("/import-youtube", response_model=SongResponse, status_code=status.HTTP_201_CREATED)
def import_youtube_song(
    payload: YouTubeImportRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from urllib.parse import urlparse

    url = payload.url.strip()
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in {"http", "https"} or not (
        host == "youtu.be" or host == "youtube.com" or host.endswith(".youtube.com")
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a valid YouTube URL (youtube.com or youtu.be).",
        )

    try:
        import yt_dlp
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="yt-dlp is not installed on the backend.",
        ) from exc

    settings = get_settings()
    song_id = str(uuid.uuid4())
    song_dir = get_song_dir(current_user.id, song_id)
    out_tmpl = str(song_dir / "original.%(ext)s")
    norm_path = song_dir / "normalized_22k.wav"

    ydl_opts = {
        "format": "bestaudio[ext=m4a]/bestaudio/best",
        "outtmpl": out_tmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
    }
    ffmpeg_exe = resolve_ffmpeg_executable()
    if ffmpeg_exe:
        ydl_opts["ffmpeg_location"] = ffmpeg_exe

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
        candidates = [p for p in song_dir.glob("original.*") if p.name != "normalized_22k.wav"]
        if not candidates:
            raise HTTPException(status_code=422, detail="Could not extract audio from this YouTube URL.")
        raw_path = candidates[0]

        meta = validate_and_decode_audio(raw_path, norm_path, settings.max_duration_seconds)
    except HTTPException:
        delete_song_files(current_user.id, song_id)
        raise
    except AudioValidationError as exc:
        delete_song_files(current_user.id, song_id)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception as exc:
        delete_song_files(current_user.id, song_id)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"YouTube import failed: {str(exc)[:220]}",
        )

    yt_title = (info.get("title") if isinstance(info, dict) else None) or "YouTube Track"
    yt_artist = (info.get("uploader") if isinstance(info, dict) else None) or None
    clean_title = (payload.title or yt_title).strip()[:255]
    clean_artist = (payload.artist or yt_artist or "").strip()[:255] or None

    song = Song(
        id=song_id,
        user_id=current_user.id,
        title=clean_title,
        artist=clean_artist,
        original_filename=f"{clean_title}.wav",
        duration=meta.duration,
        sample_rate=meta.sample_rate,
        channels=meta.channels,
        file_format=meta.file_format,
        file_size_bytes=raw_path.stat().st_size,
        original_audio_path=str(raw_path),
        normalized_wav_path=str(norm_path),
        waveform_peaks_json=json.dumps(meta.waveform_peaks),
    )
    db.add(song)
    db.commit()
    db.refresh(song)
    return _song_to_response(song, db)


@router.get("", response_model=List[SongResponse])
def list_songs(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    songs = db.query(Song).filter(Song.user_id == current_user.id).order_by(Song.created_at.desc()).all()
    return [_song_to_response(s, db) for s in songs]


@router.get("/{song_id}", response_model=SongResponse)
def get_song(song_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    song = get_owned_song(song_id, current_user, db)
    return _song_to_response(song, db)


@router.patch("/{song_id}", response_model=SongResponse)
def update_song(
    song_id: str,
    payload: SongUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    if payload.title is not None:
        song.title = payload.title.strip()
    if payload.artist is not None:
        song.artist = payload.artist.strip() or None
    db.commit()
    db.refresh(song)
    return _song_to_response(song, db)


@router.delete("/{song_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_song(song_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    song = get_owned_song(song_id, current_user, db)
    user_id = song.user_id
    db.delete(song)
    db.commit()
    delete_song_files(user_id, song_id)


@router.get("/{song_id}/audio")
def stream_song_audio(
    song_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    song = get_owned_song(song_id, current_user, db)
    audio_path = Path(song.original_audio_path)
    guessed_type, _ = mimetypes.guess_type(str(audio_path))
    media_type = guessed_type or "audio/wav"
    return stream_file_with_range(audio_path, request, media_type=media_type)
