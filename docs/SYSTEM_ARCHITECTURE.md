# System Architecture — ChordAI

## 1. High-Level Overview

ChordAI separates **Chord Recognition** (harmonic analysis), **Beat & Section Tracking** (rhythmic/structural analysis), **Instrument Source Separation** (audio stem extraction), and **Chord Sheet Publishing** (ChordPro/lyrics/PDF) into independent, modular backend services coordinated by an asynchronous job pipeline.

```
┌──────────────────────────────────────────────────────────────────────┐
│                         Next.js Frontend (TS)                        │
│  Landing/Upload │ Library │ Chord Studio │ Stem Mixer │ Sheet Editor │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ REST + HTTP Range Audio Streaming
┌───────────────────────────────▼──────────────────────────────────────┐
│                        FastAPI Backend (/api/v1)                     │
│  Auth (JWT) │ Songs & Upload │ Jobs API │ Chords/Sheets/Loops API    │
└──────┬─────────────────────────┬──────────────────────────┬──────────┘
       │                         │                          │
       ▼                         ▼                          ▼
┌──────────────┐        ┌─────────────────┐       ┌────────────────────┐
│ PostgreSQL / │        │ Job Queue       │       │ Private File Store │
│ SQLite (Dev) │        │ (Redis+RQ or    │       │ (Local FS / S3)    │
│ Metadata,    │        │  ThreadPool)    │       │ Original Audio &   │
│ Chords,      │        │                 │       │ Separated Stems    │
│ Sheets, Jobs │        └────────┬────────┘       └────────────────────┘
└──────────────┘                 │
             ┌───────────────────┼───────────────────┐
             ▼                   ▼                   ▼
   ┌──────────────────┐ ┌─────────────────┐ ┌──────────────────────┐
   │ Chord Recognition│ │ Beat & Section  │ │ Stem Separation      │
   │ - Harmonic HMM   │ │ - Librosa       │ │ - Demucs (4s / 6s)   │
   │ - BTC (Optional) │ │ - Beat This!    │ │ - Spectral Fallback  │
   │                  │ │   (Optional)    │ │ - StemConsole (Opt.) │
   └──────────────────┘ └─────────────────┘ └──────────────────────┘
```

## 2. Core Architectural Principles

1. **Independence of AI Tasks:**
   - Chord recognition and stem separation are distinct pipelines with independent `AnalysisJobs` records.
   - Users can additionally run chord analysis *on an isolated stem* (e.g., `guitar` or `piano`) via `source_stem_id` to inspect instrument-specific harmony without overwriting the full-mix transcription.
2. **Original vs. Transposed Separation:**
   - The database stores the canonical detected (and user-edited) chords in `chord_events`.
   - Transposition (`+/- semitones`) and Capo offsets are computed non-destructively at presentation/export time (`transposed_key`, `capo` in `chord_sheets` and client state).
3. **No Audio Blobs in Database:**
   - PostgreSQL/SQLite stores only metadata, file paths, and precomputed 600-point waveform peak arrays (`waveform_peaks_json`).
   - Audio and stem files live on disk (or S3-compatible object storage in production) and are streamed via HTTP `206 Partial Content` range requests for instant seeking.
4. **Asynchronous Job Execution:**
   - Long-running analysis and stem separation run asynchronously via `JobRunner` (Redis + RQ when `REDIS_URL` is configured, or an in-process `ThreadPoolExecutor` for zero-setup local development).
   - Every job tracks real stage progress (`0–100%`), status (`queued`, `processing`, `completed`, `failed`, `cancelled`), and supports cancellation.

## 3. Security, Validation & Retention

- **Upload Validation:** Uploaded files are inspected via **magic bytes / container signatures** (ID3/MP3 sync, `RIFF`/`WAVE`, `fLaC`, `OggS`, ISO BMFF `ftyp` for M4A/AAC) and verified by FFmpeg/soundfile decoding—never trusting extensions or MIME headers.
- **Safe FFmpeg Execution:** All FFmpeg calls use argument arrays (`shell=False`) with validated internal file paths.
- **Size & Duration Limits:** Configurable via `MAX_UPLOAD_MB` (default `100`) and `MAX_DURATION_SECONDS` (default `900`).
- **Ownership & Auth:** JWT bearer authentication (`PBKDF2-HMAC-SHA256` password hashing + guest session support) enforces per-user ownership on all songs, stems, sheets, loops, and jobs.
- **Deletion & Retention:** `DELETE /api/v1/songs/{song_id}` cascades all database records and removes original audio + stem directories from storage. Uploaded audio is never used for model training.
