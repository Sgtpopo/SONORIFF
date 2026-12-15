"""Asynchronous job runner for chord analysis and stem separation."""

import json
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from app.config import get_settings
from app.database import SessionLocal
from app.models import (
    AnalysisJob,
    ChordEvent,
    Song,
    SongAnalysis,
    SongSection,
    StemAsset,
)
from app.services.beat_tracking.beat_this_adapter import BeatThisTracker
from app.services.beat_tracking.librosa_tracker import LibrosaBeatTracker
from app.services.chord_recognition.btc_adapter import BTCChordAnalyzer
from app.services.chord_recognition.harmonic_hmm import HarmonicTemplateHMMAnalyzer
from app.services.stem_separation.demucs_provider import DemucsProvider
from app.services.stem_separation.spectral_fallback import SpectralFallbackProvider
from app.services.stem_separation.stemconsole_provider import StemConsoleProvider
from app.storage import get_stems_dir

_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="chordai-worker")
_cancel_flags: dict[str, threading.Event] = {}


def get_chord_analyzer(override_name: Optional[str] = None):
    settings = get_settings()
    choice = (override_name or settings.chord_analyzer).lower()
    if choice == "btc" and settings.btc_model_path:
        return BTCChordAnalyzer(Path(settings.btc_model_path))
    return HarmonicTemplateHMMAnalyzer()


def get_beat_tracker():
    settings = get_settings()
    if settings.beat_tracker.lower() == "beat_this":
        try:
            return BeatThisTracker()
        except Exception:
            pass
    return LibrosaBeatTracker()


def get_stem_provider(provider_name: str = "auto"):
    settings = get_settings()
    choice = (provider_name if provider_name != "auto" else settings.stem_provider).lower()
    demucs = DemucsProvider()
    stemconsole = StemConsoleProvider()
    spectral = SpectralFallbackProvider()

    if choice == "demucs":
        return demucs if demucs.is_available() else spectral
    if choice == "stemconsole":
        return stemconsole if stemconsole.is_available() else spectral
    if choice == "spectral":
        return spectral

    # auto: prefer Demucs if installed, else SpectralFallback
    if demucs.is_available():
        return demucs
    return spectral


def request_job_cancellation(job_id: str) -> None:
    ev = _cancel_flags.get(job_id)
    if ev:
        ev.set()


def _is_cancelled(job_id: str, db) -> bool:
    ev = _cancel_flags.get(job_id)
    if ev and ev.is_set():
        return True
    job = db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
    return bool(job and job.status == "cancelled")


def _update_job(db, job_id: str, **kwargs) -> None:
    job = db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
    if not job:
        return
    for k, v in kwargs.items():
        setattr(job, k, v)
    db.commit()


def run_chord_analysis_job(
    job_id: str,
    song_id: str,
    stem_id: Optional[str] = None,
    analyzer_override: Optional[str] = None,
) -> None:
    db = SessionLocal()
    cancel_ev = _cancel_flags.setdefault(job_id, threading.Event())
    try:
        song = db.query(Song).filter(Song.id == song_id).first()
        if not song:
            _update_job(db, job_id, status="failed", error_message="Song not found.")
            return

        target_audio = Path(song.normalized_wav_path or song.original_audio_path)
        if stem_id:
            stem = db.query(StemAsset).filter(StemAsset.id == stem_id, StemAsset.song_id == song_id).first()
            if not stem:
                _update_job(db, job_id, status="failed", error_message="Target stem not found.")
                return
            target_audio = Path(stem.file_path)

        _update_job(db, job_id, status="processing", progress=15, stage_message="Tracking beats, tempo, and bars...")
        if cancel_ev.is_set() or _is_cancelled(job_id, db):
            _update_job(db, job_id, status="cancelled", stage_message="Cancelled")
            return

        beat_tracker = get_beat_tracker()
        beat_res = beat_tracker.track(target_audio)

        _update_job(db, job_id, progress=55, stage_message="Analyzing harmonic chord progression...")
        if cancel_ev.is_set() or _is_cancelled(job_id, db):
            _update_job(db, job_id, status="cancelled", stage_message="Cancelled")
            return

        analyzer = get_chord_analyzer(analyzer_override)
        chord_res = analyzer.analyze(target_audio, beats=beat_res.beats, bars=beat_res.bars)

        _update_job(db, job_id, progress=85, stage_message="Saving analysis and beat-aligned chords...")

        # Replace existing analysis for this (song_id, source_stem_id)
        db.query(SongAnalysis).filter(
            SongAnalysis.song_id == song_id,
            SongAnalysis.source_stem_id == stem_id,
        ).delete()
        db.query(ChordEvent).filter(
            ChordEvent.song_id == song_id,
            ChordEvent.source_stem_id == stem_id,
        ).delete()

        analysis_row = SongAnalysis(
            song_id=song_id,
            source_stem_id=stem_id,
            detected_key=chord_res.detected_key,
            key_confidence=chord_res.key_confidence,
            bpm=beat_res.bpm,
            time_signature=beat_res.time_signature,
            beats_json=json.dumps(beat_res.beats),
            downbeats_json=json.dumps(beat_res.downbeats),
            bars_json=json.dumps(beat_res.bars),
            analyzer_name=chord_res.analyzer_name,
            analysis_version=chord_res.analysis_version,
        )
        db.add(analysis_row)

        for idx, c in enumerate(chord_res.chords):
            db.add(
                ChordEvent(
                    song_id=song_id,
                    source_stem_id=stem_id,
                    start_time=c.start_time,
                    end_time=c.end_time,
                    chord_name=c.chord_name,
                    confidence=c.confidence,
                    beat_position=c.beat_position,
                    bar_position=c.bar_position,
                    manually_edited=False,
                    sort_order=idx,
                )
            )

        # Save structural sections only on full-mix analysis if none exist yet
        if stem_id is None:
            existing_secs = db.query(SongSection).filter(SongSection.song_id == song_id).count()
            if existing_secs == 0:
                for idx, sec in enumerate(beat_res.sections):
                    db.add(
                        SongSection(
                            song_id=song_id,
                            section_name=sec.section_name,
                            start_time=sec.start_time,
                            end_time=sec.end_time,
                            sort_order=idx,
                        )
                    )

        db.commit()
        _update_job(
            db,
            job_id,
            status="completed",
            progress=100,
            stage_message="Analysis complete",
            completed_at=datetime.now(timezone.utc),
        )
    except Exception as exc:
        db.rollback()
        _update_job(
            db,
            job_id,
            status="failed",
            error_message=str(exc),
            completed_at=datetime.now(timezone.utc),
        )
    finally:
        _cancel_flags.pop(job_id, None)
        db.close()


def run_stem_separation_job(job_id: str, song_id: str, mode: str = "4stem", provider_name: str = "auto") -> None:
    db = SessionLocal()
    cancel_ev = _cancel_flags.setdefault(job_id, threading.Event())
    try:
        song = db.query(Song).filter(Song.id == song_id).first()
        if not song:
            _update_job(db, job_id, status="failed", error_message="Song not found.")
            return

        provider = get_stem_provider(provider_name)
        stems_dir = get_stems_dir(song.user_id, song.id)

        def _progress(pct: int, msg: str):
            if cancel_ev.is_set() or _is_cancelled(job_id, db):
                raise InterruptedError("Job cancelled by user.")
            _update_job(db, job_id, status="processing", progress=pct, stage_message=msg)

        _update_job(db, job_id, status="processing", progress=5, stage_message=f"Starting {provider.name} ({mode})...")
        outputs = provider.separate(
            Path(song.original_audio_path),
            stems_dir,
            mode=mode,
            progress_cb=_progress,
        )

        # Replace previous stems for this song
        db.query(StemAsset).filter(StemAsset.song_id == song_id).delete()
        for st in outputs:
            db.add(
                StemAsset(
                    song_id=song_id,
                    instrument_name=st.instrument_name,
                    model_name=st.model_name,
                    is_experimental=st.is_experimental,
                    file_path=str(st.file_path),
                    duration=st.duration,
                    sample_rate=st.sample_rate,
                    waveform_peaks_json=json.dumps(st.waveform_peaks),
                    processing_status="ready",
                )
            )
        db.commit()
        _update_job(
            db,
            job_id,
            status="completed",
            progress=100,
            stage_message=f"Separated {len(outputs)} stems ({provider.name})",
            completed_at=datetime.now(timezone.utc),
        )
    except InterruptedError:
        _update_job(db, job_id, status="cancelled", stage_message="Cancelled", completed_at=datetime.now(timezone.utc))
    except Exception as exc:
        db.rollback()
        _update_job(
            db,
            job_id,
            status="failed",
            error_message=str(exc),
            completed_at=datetime.now(timezone.utc),
        )
    finally:
        _cancel_flags.pop(job_id, None)
        db.close()


def enqueue_job(fn, *args, **kwargs) -> None:
    """Dispatch job via Redis/RQ if REDIS_URL is configured, otherwise local ThreadPoolExecutor."""
    settings = get_settings()
    if settings.redis_url:
        try:
            from redis import Redis
            from rq import Queue

            q = Queue("chordai", connection=Redis.from_url(settings.redis_url))
            q.enqueue(fn, *args, **kwargs, job_timeout=900)
            return
        except Exception:
            pass
    _executor.submit(fn, *args, **kwargs)
