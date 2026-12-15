"""End-to-end automated test suite for ChordAI backend services and API."""

import subprocess
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from app.services.audio_io import resolve_ffmpeg_executable
from app.services.chord_recognition.harmonic_hmm import HarmonicTemplateHMMAnalyzer
from app.services.chord_recognition.music_theory import NOTE_TO_PC, transpose_chord, transpose_key
from app.services.chord_sheet.chordpro import (
    chordpro_to_aligned_lines,
    generate_chordpro_from_analysis,
    transpose_chordpro,
)


def _synth_chord_segment(freqs_hz: list[float], duration: float, sr: int = 22050, bpm: float = 120.0) -> np.ndarray:
    """Synthesize a rich harmonic chord with subtle beat-synced pulse."""
    t = np.linspace(0, duration, int(sr * duration), endpoint=False)
    sig = np.zeros_like(t, dtype=np.float32)
    for f in freqs_hz:
        # Fundamental + 2nd + 3rd harmonic for realistic timbre
        sig += 0.55 * np.sin(2 * np.pi * f * t)
        sig += 0.25 * np.sin(2 * np.pi * (2 * f) * t)
        sig += 0.12 * np.sin(2 * np.pi * (3 * f) * t)
    # Gentle rhythmic envelope at quarter-note rate
    beat_freq = bpm / 60.0
    env = 0.72 + 0.28 * np.maximum(0.0, np.sin(2 * np.pi * beat_freq * t))
    sig *= env
    # Fade in/out 20ms to avoid clicks
    fade = min(int(0.02 * sr), len(sig) // 4)
    if fade > 0:
        sig[:fade] *= np.linspace(0, 1, fade)
        sig[-fade:] *= np.linspace(1, 0, fade)
    peak = np.max(np.abs(sig)) + 1e-6
    return (0.65 * sig / peak).astype(np.float32)


def _midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def _chord_freqs(root_midi: int, intervals: list[int]) -> list[float]:
    return [_midi_to_hz(root_midi + iv) for iv in intervals]


def _make_progression_wav(path: Path, sr: int = 22050) -> list[tuple[float, float, str]]:
    """Build C -> G -> Am -> F (2s each = 8s total) + 2s drum-like noise (No Chord)."""
    segs = [
        ("C", _chord_freqs(48, [0, 4, 7, 12, 16])),     # C major
        ("G", _chord_freqs(43, [0, 4, 7, 12, 19])),     # G major
        ("Am", _chord_freqs(45, [0, 3, 7, 12, 15])),    # A minor
        ("F", _chord_freqs(41, [0, 4, 7, 12, 17])),     # F major
    ]
    audio_parts = []
    expected = []
    cur_t = 0.0
    for name, freqs in segs:
        part = _synth_chord_segment(freqs, duration=2.0, sr=sr, bpm=120.0)
        audio_parts.append(part)
        expected.append((cur_t, cur_t + 2.0, name))
        cur_t += 2.0

    # Add 2s of unpitched percussive clicks (No Chord)
    rng = np.random.default_rng(42)
    perc = np.zeros(int(2.0 * sr), dtype=np.float32)
    for beat_i in range(4):
        idx = int(beat_i * 0.5 * sr)
        burst_len = int(0.04 * sr)
        perc[idx : idx + burst_len] = (
            rng.normal(0, 0.35, burst_len) * np.exp(-np.linspace(0, 8, burst_len))
        ).astype(np.float32)
    audio_parts.append(perc)
    expected.append((cur_t, cur_t + 2.0, "N"))

    full = np.concatenate(audio_parts)
    sf.write(str(path), full, sr, subtype="PCM_16")
    return expected


def _compute_wcsr(predicted: list, expected: list[tuple[float, float, str]], step: float = 0.1) -> float:
    """Weighted Chord Symbol Recall evaluated at 0.1s grid points."""
    total_dur = expected[-1][1]
    times = np.arange(0.1, total_dur - 0.1, step)
    correct = 0
    for t in times:
        exp_lbl = next((lbl for s, e, lbl in expected if s <= t < e), "N")
        pred_lbl = next((c.chord_name for c in predicted if c.start_time <= t < c.end_time), "N")
        if pred_lbl == exp_lbl:
            correct += 1
    return correct / max(len(times), 1)


def test_transposition_and_capo_math():
    assert transpose_chord("C", 2) == "D"
    assert transpose_chord("Am7", 3) == "Cm7"
    assert transpose_chord("G/B", 5, prefer_flats=True) == "C/E"
    assert transpose_chord("N", 4) == "N"
    assert transpose_key("Am", 2) == "Bm"
    assert transpose_key("C", 5, ) == "F"
    assert NOTE_TO_PC["F#"] == NOTE_TO_PC["Gb"]


def test_chord_recognition_accuracy_on_synthesized_audio(tmp_path):
    wav_path = tmp_path / "prog.wav"
    expected = _make_progression_wav(wav_path)

    analyzer = HarmonicTemplateHMMAnalyzer()
    result = analyzer.analyze(wav_path)

    wcsr = _compute_wcsr(result.chords, expected)
    print(f"Synthesized C-G-Am-F + N WCSR = {wcsr:.3f}, detected_key={result.detected_key}")
    assert wcsr >= 0.80, f"Expected WCSR >= 0.80, got {wcsr:.3f}: {result.chords}"
    assert any(c.chord_name == "N" for c in result.chords), "Expected No-Chord detection on percussive tail"


def test_chordpro_roundtrip_and_alignment():
    pro = generate_chordpro_from_analysis(
        title="Test Song",
        artist="Tester",
        key="Am",
        bpm=96.0,
        chords=[
            {"chord_name": "Am", "start_time": 0.0, "end_time": 2.0},
            {"chord_name": "F", "start_time": 2.0, "end_time": 4.0},
            {"chord_name": "C", "start_time": 4.0, "end_time": 6.0},
            {"chord_name": "G", "start_time": 6.0, "end_time": 8.0},
        ],
        sections=[{"section_name": "Verse 1", "start_time": 0.0, "end_time": 8.0}],
    )
    assert "{title: Test Song}" in pro
    assert "[Am]" in pro and "[F]" in pro

    transposed, new_key = transpose_chordpro(pro, semitones=2, capo=0)
    assert new_key == "Bm"
    assert "[Bm]" in transposed

    blocks = chordpro_to_aligned_lines("{comment: Chorus}\n[Am]Hello [F]world")
    assert blocks[0]["type"] == "section" and blocks[0]["label"] == "Chorus"
    assert "Am" in blocks[1]["chords"] and "F" in blocks[1]["chords"]
    assert blocks[1]["lyrics"] == "Hello world"


def test_full_api_workflow(client, tmp_path):
    # 1. Create guest session
    auth_resp = client.post("/api/v1/auth/guest")
    assert auth_resp.status_code == 200
    token = auth_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Reject spoofed .mp3 file containing plain text
    bad_file = tmp_path / "fake.mp3"
    bad_file.write_text("This is not an audio file at all.")
    with open(bad_file, "rb") as f:
        bad_resp = client.post(
            "/api/v1/songs",
            headers=headers,
            files={"file": ("fake.mp3", f, "audio/mpeg")},
        )
    assert bad_resp.status_code == 400

    # 3. Upload real synthesized WAV (and test MP3 if FFmpeg available)
    wav_path = tmp_path / "demo_song.wav"
    _make_progression_wav(wav_path)

    ffmpeg_exe = resolve_ffmpeg_executable()
    upload_path = wav_path
    upload_mime = "audio/wav"
    if ffmpeg_exe:
        mp3_path = tmp_path / "demo_song.mp3"
        subprocess.run(
            [ffmpeg_exe, "-y", "-v", "error", "-i", str(wav_path), "-b:a", "128k", str(mp3_path)],
            check=True,
        )
        upload_path = mp3_path
        upload_mime = "audio/mpeg"

    with open(upload_path, "rb") as f:
        up_resp = client.post(
            "/api/v1/songs",
            headers=headers,
            data={"title": "Demo Progression", "artist": "ChordAI Synth"},
            files={"file": (upload_path.name, f, upload_mime)},
        )
    assert up_resp.status_code == 201, up_resp.text
    song = up_resp.json()
    song_id = song["id"]
    assert song["duration"] > 9.0
    assert len(song["waveform_peaks"]) == 600

    # 4. Trigger & wait for chord analysis job
    job_resp = client.post(f"/api/v1/songs/{song_id}/analyze", headers=headers)
    assert job_resp.status_code == 202
    job_id = job_resp.json()["id"]

    for _ in range(40):
        st = client.get(f"/api/v1/jobs/{job_id}", headers=headers).json()
        if st["status"] in {"completed", "failed"}:
            break
        time.sleep(0.25)
    assert st["status"] == "completed", st

    analysis = client.get(f"/api/v1/songs/{song_id}/analysis", headers=headers).json()
    assert len(analysis["chords"]) >= 4
    assert analysis["bpm"] > 0

    # 5. Manual chord edit, split, merge, add, delete & persistence
    first_chord = analysis["chords"][0]
    patch_resp = client.patch(
        f"/api/v1/songs/{song_id}/chords/{first_chord['id']}",
        headers=headers,
        json={"chord_name": "Cmaj7"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["manually_edited"] is True
    assert patch_resp.json()["chord_name"] == "Cmaj7"

    mid = (first_chord["start_time"] + first_chord["end_time"]) / 2.0
    split_resp = client.post(
        f"/api/v1/songs/{song_id}/chords/{first_chord['id']}/split",
        headers=headers,
        json={"split_time": mid, "second_chord_name": "G"},
    )
    assert split_resp.status_code == 200
    split_pair = split_resp.json()
    assert len(split_pair) == 2

    merge_resp = client.post(
        f"/api/v1/songs/{song_id}/chords/{split_pair[0]['id']}/merge",
        headers=headers,
        json={"target_chord_id": split_pair[1]["id"]},
    )
    assert merge_resp.status_code == 200

    # 6. Practice loop save & retrieve
    loop_resp = client.post(
        f"/api/v1/songs/{song_id}/loops",
        headers=headers,
        json={"loop_name": "Chorus Practice", "start_time": 2.0, "end_time": 6.0},
    )
    assert loop_resp.status_code == 201
    loops = client.get(f"/api/v1/songs/{song_id}/loops", headers=headers).json()
    assert len(loops) == 1

    # 7. Stem separation (spectral fallback) & stem download
    sep_resp = client.post(
        f"/api/v1/songs/{song_id}/separate",
        headers=headers,
        json={"mode": "4stem", "provider": "spectral"},
    )
    assert sep_resp.status_code == 202
    sep_job_id = sep_resp.json()["id"]
    for _ in range(40):
        sep_st = client.get(f"/api/v1/jobs/{sep_job_id}", headers=headers).json()
        if sep_st["status"] in {"completed", "failed"}:
            break
        time.sleep(0.25)
    assert sep_st["status"] == "completed", sep_st

    stems = client.get(f"/api/v1/songs/{song_id}/stems", headers=headers).json()
    assert len(stems) == 4
    durations = [s["duration"] for s in stems]
    assert max(durations) - min(durations) < 0.05

    stem_dl = client.get(f"/api/v1/songs/{song_id}/stems/{stems[0]['id']}/audio?download=1", headers=headers)
    assert stem_dl.status_code == 200
    assert stem_dl.content[:4] == b"RIFF"

    # 8. Chord sheet & exports (ChordPro, TXT, PDF)
    sheet = client.get(f"/api/v1/songs/{song_id}/sheet", headers=headers).json()
    assert "{title: Demo Progression}" in sheet["chordpro_content"]

    for fmt, magic in [("chordpro", b"{title:"), ("txt", b"Demo Progression"), ("pdf", b"%PDF-")]:
        exp = client.post(
            f"/api/v1/songs/{song_id}/exports",
            headers=headers,
            json={"format": fmt, "semitones": 2, "capo": 0},
        )
        assert exp.status_code == 200
        assert magic in exp.content[:64]

    # 9. Reject non-YouTube URL on /import-youtube
    bad_yt = client.post(
        "/api/v1/songs/import-youtube",
        headers=headers,
        json={"url": "https://example.com/not-youtube"},
    )
    assert bad_yt.status_code == 400

    # 10. Delete song & verify cleanup
    del_resp = client.delete(f"/api/v1/songs/{song_id}", headers=headers)
    assert del_resp.status_code == 204
    assert client.get(f"/api/v1/songs/{song_id}", headers=headers).status_code == 404
