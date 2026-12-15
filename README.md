# SONORIFF

**AI-Powered Music Chord Recognition, Instrument Separation & Interactive Chord Sheet Studio**

SONORIFF analyzes uploaded songs (MP3, WAV, FLAC, M4A, AAC, OGG), detects chords, key, BPM, beats, and musical sections, synchronizes playback with an interactive waveform timeline, separates instrument stems for multitrack mixing, and provides a ChordPro-compatible Chord Sheet Editor with transposition, capo, guitar/piano chord diagrams, and PDF/TXT/Print export.

---

## Quick Start (Windows)

Double-click **`start-sonoriff.bat`** in the project root to launch both the FastAPI backend (`http://127.0.0.1:8000`) and Next.js frontend (`http://localhost:3000`) and open SONORIFF in your browser.

---

## Documentation
- [Technical Research](docs/TECHNICAL_RESEARCH.md) — BTC-ISMIR19, Beat This!, Demucs, BS-RoFormer, StemConsole API
- [System Architecture](docs/SYSTEM_ARCHITECTURE.md) — Decoupled services, database, job queue, storage, security
- [Model & API Comparison](docs/MODEL_AND_API_COMPARISON.md) — Tradeoffs across chord, beat, and stem engines
- [License & Attribution](docs/LICENSE_AND_ATTRIBUTION.md) — Code vs. pretrained model weight & dataset terms

---

## Local Development Setup

### 1. Backend (FastAPI + Python 3.12)
```powershell
cd backend
.\.venv\Scripts\activate
copy .env.example .env
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (Next.js + TypeScript + Tailwind CSS)
```powershell
cd frontend
copy .env.example .env.local
npm install
npm run dev
```
Open **http://localhost:3000** in your browser.

---

## Optional Neural Models (Demucs / BTC / Beat This!)
The default setup runs 100% on CPU with permissive dependencies (`HarmonicTemplateHMMAnalyzer`, `LibrosaBeatTracker`, and `SpectralFallbackProvider`).
To enable neural 4-stem/6-stem separation (`htdemucs` / `htdemucs_6s`) or optional ONNX/PyTorch models:
```powershell
cd backend
.\.venv\Scripts\pip install -r requirements-ml.txt
```
See [docs/LICENSE_AND_ATTRIBUTION.md](docs/LICENSE_AND_ATTRIBUTION.md) for pretrained weight licensing details.

---

## Running Automated Tests
```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

---

## Docker Compose (Production-style Stack)
```bash
docker compose up --build
```
Starts PostgreSQL 16, Redis 7, FastAPI backend, RQ worker, and Next.js frontend.
