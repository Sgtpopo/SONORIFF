"""Pytest configuration and isolated test client/database setup."""

import os
import sys
from pathlib import Path

import pytest

# Ensure backend/ is on sys.path
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


@pytest.fixture(scope="session")
def test_env(tmp_path_factory):
    base = tmp_path_factory.mktemp("chordai_test")
    db_path = base / "test.db"
    storage_dir = base / "storage"
    storage_dir.mkdir(parents=True, exist_ok=True)

    os.environ["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"
    os.environ["STORAGE_DIR"] = str(storage_dir)
    os.environ["SECRET_KEY"] = "test-secret-key-for-pytest"
    os.environ["REDIS_URL"] = ""

    # Clear cached settings so test env takes effect
    from app.config import get_settings
    get_settings.cache_clear()
    return base


@pytest.fixture(scope="session")
def client(test_env):
    from fastapi.testclient import TestClient
    from app.database import Base, engine
    from app.main import app

    Base.metadata.create_all(bind=engine)
    with TestClient(app) as c:
        yield c
