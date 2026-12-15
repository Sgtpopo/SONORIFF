"""Private local filesystem storage helper (with clean abstraction for S3)."""

import shutil
from pathlib import Path

from app.config import get_settings


def get_song_dir(user_id: str, song_id: str) -> Path:
    settings = get_settings()
    path = settings.storage_path / user_id / song_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_stems_dir(user_id: str, song_id: str) -> Path:
    path = get_song_dir(user_id, song_id) / "stems"
    path.mkdir(parents=True, exist_ok=True)
    return path


def delete_song_files(user_id: str, song_id: str) -> None:
    settings = get_settings()
    song_dir = settings.storage_path / user_id / song_id
    if song_dir.exists() and song_dir.is_dir():
        shutil.rmtree(song_dir, ignore_errors=True)
