"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "SONORIFF"
    environment: str = "development"
    debug: bool = True

    # Security
    secret_key: str = "sonoriff-dev-secret-change-in-production-7f9a3e2b1c"
    access_token_expire_minutes: int = 10080  # 7 days
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,https://appassets.androidplatform.net"
    google_client_id: str = ""

    # Database
    database_url: str = "sqlite:///./data/sonoriff.db"

    # Background Queue
    redis_url: str = ""

    # Storage & Audio Limits
    storage_dir: str = "./data/storage"
    max_upload_mb: int = 100
    max_duration_seconds: int = 900
    ffmpeg_path: str = ""

    # AI Engines
    chord_analyzer: str = "harmonic_hmm"
    btc_model_path: str = ""
    beat_tracker: str = "librosa"
    stem_provider: str = "auto"

    # Optional StemConsole API (server-side only)
    stemconsole_api_key: str = ""
    stemconsole_api_base_url: str = "https://stemconsole.ai/api/v1"

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def storage_path(self) -> Path:
        path = Path(self.storage_dir)
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024


@lru_cache
def get_settings() -> Settings:
    return Settings()
