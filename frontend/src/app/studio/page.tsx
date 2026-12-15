"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Bookmark,
  FileText,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
} from "lucide-react";
import NavHeader from "@/components/NavHeader";
import WaveformTimeline from "@/components/WaveformTimeline";
import TransposeControls from "@/components/TransposeControls";
import ChordDiagram from "@/components/ChordDiagram";
import ChordEditorPanel from "@/components/ChordEditorPanel";
import {
  createLoop,
  deleteLoop,
  formatTime,
  getAnalysis,
  getJob,
  getSong,
  listLoops,
  resolveSongAudioUrl,
  startAnalysis,
} from "@/lib/api";
import { shouldPreferFlats, transposeChord, transposeKey } from "@/lib/musicTheory";
import type { ChordEvent, Job, PracticeLoop, Song, SongAnalysis } from "@/lib/types";

export default function SongStudioPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#000000]" />}>
      <SongStudioInner />
    </Suspense>
  );
}

function SongStudioInner() {
  const params = useSearchParams();
  const songId = params.get("id") || "";
  const audioRef = useRef<HTMLAudioElement>(null);

  const [song, setSong] = useState<Song | null>(null);
  const [audioSrc, setAudioSrc] = useState<string>("");
  const [analysis, setAnalysis] = useState<SongAnalysis | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [loops, setLoops] = useState<PracticeLoop[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(0.9);

  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [loopActive, setLoopActive] = useState(false);
  const [loopName, setLoopName] = useState("");

  const [semitones, setSemitones] = useState(0);
  const [capo, setCapo] = useState(0);
  const [selectedChordId, setSelectedChordId] = useState<string | null>(null);

  const loadSongAndAnalysis = useCallback(async () => {
    if (!songId) {
      setLoading(false);
      setError("No song ID specified.");
      return;
    }
    try {
      const [s, srcUrl] = await Promise.all([getSong(songId), resolveSongAudioUrl(songId)]);
      setSong(s);
      setAudioSrc(srcUrl);
      try {
        const a = await getAnalysis(songId);
        setAnalysis(a);
      } catch {
        setAnalysis(null);
      }
      const lp = await listLoops(songId);
      setLoops(lp);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load song");
    } finally {
      setLoading(false);
    }
  }, [songId]);

  useEffect(() => {
    loadSongAndAnalysis();
  }, [loadSongAndAnalysis]);

  async function triggerAnalysis() {
    if (!songId) return;
    try {
      const j = await startAnalysis(songId);
      setJob(j);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start analysis");
    }
  }

  useEffect(() => {
    if (!job || ["completed", "failed", "cancelled"].includes(job.status)) return;
    const timer = setInterval(async () => {
      try {
        const updated = await getJob(job.id);
        setJob(updated);
        if (updated.status === "completed") {
          await loadSongAndAnalysis();
        }
      } catch {
        // ignore transient poll error
      }
    }, 600);
    return () => clearInterval(timer);
  }, [job, loadSongAndAnalysis]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
    (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    el.volume = volume;
  }, [playbackRate, volume]);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        const t = el.currentTime;
        setCurrentTime(t);
        if (loopActive && loopStart !== null && loopEnd !== null && loopEnd > loopStart) {
          if (t >= loopEnd || t < loopStart - 0.15) {
            el.currentTime = loopStart;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    if (playing) rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, loopActive, loopStart, loopEnd]);

  const seekTo = useCallback((t: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, t);
    setCurrentTime(el.currentTime);
  }, []);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  }, []);

  const chords = useMemo(() => analysis?.chords || [], [analysis]);
  const activeIdx = useMemo(
    () => chords.findIndex((c) => currentTime >= c.start_time && currentTime < c.end_time),
    [chords, currentTime]
  );
  const activeChord = activeIdx >= 0 ? chords[activeIdx] : null;
  const nextChord = activeIdx >= 0 && activeIdx + 1 < chords.length ? chords[activeIdx + 1] : chords[0] || null;
  const upcomingChords = useMemo(
    () => (activeIdx >= 0 ? chords.slice(activeIdx + 1, activeIdx + 5) : chords.slice(0, 4)),
    [chords, activeIdx]
  );

  const selectedChord = useMemo(
    () => chords.find((c) => c.id === selectedChordId) || activeChord || null,
    [chords, selectedChordId, activeChord]
  );
  const selectedNextChord = useMemo(() => {
    if (!selectedChord) return null;
    const idx = chords.findIndex((c) => c.id === selectedChord.id);
    return idx >= 0 && idx + 1 < chords.length ? chords[idx + 1] : null;
  }, [chords, selectedChord]);

  const origKey = analysis?.detected_key || "C";
  const displayKey = transposeKey(origKey, semitones);
  const preferFlats = shouldPreferFlats(displayKey);
  const shapeShift = semitones - capo;

  const jumpChord = useCallback(
    (dir: -1 | 1) => {
      if (chords.length === 0) return;
      const idx = activeIdx >= 0 ? activeIdx : 0;
      const target = Math.max(0, Math.min(chords.length - 1, idx + dir));
      seekTo(chords[target].start_time);
    },
    [chords, activeIdx, seekTo]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        jumpChord(-1);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        jumpChord(1);
      } else if (e.key.toLowerCase() === "a") {
        setLoopStart(currentTime);
      } else if (e.key.toLowerCase() === "b") {
        setLoopEnd(currentTime);
        setLoopActive(true);
      } else if (e.key.toLowerCase() === "l") {
        setLoopActive((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, jumpChord, currentTime]);

  async function handleSaveLoop() {
    if (loopStart === null || loopEnd === null || loopEnd <= loopStart) return;
    const lp = await createLoop(songId, {
      loop_name: loopName.trim() || `Loop ${formatTime(loopStart)}–${formatTime(loopEnd)}`,
      start_time: loopStart,
      end_time: loopEnd,
    });
    setLoops((prev) => [...prev, lp]);
    setLoopName("");
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-[#000000]">
        <NavHeader />
        <div className="flex flex-1 items-center justify-center text-sm text-[#A1A1A6]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-purple-400" />
          Loading Studio...
        </div>
      </div>
    );
  }

  if (!song) {
    return (
      <div className="min-h-screen flex flex-col bg-[#000000]">
        <NavHeader />
        <div className="mx-auto max-w-xl p-10 text-center">
          <p className="text-rose-400">{error || "Song not found."}</p>
          <Link href="/library" className="mt-4 inline-block text-xs text-purple-400 hover:underline">
            Back to Library
          </Link>
        </div>
      </div>
    );
  }

  const dispActiveChord = activeChord ? transposeChord(activeChord.chord_name, shapeShift, preferFlats) : "—";
  const dispNextChord = nextChord ? transposeChord(nextChord.chord_name, shapeShift, preferFlats) : "—";

  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <NavHeader />
      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          onEnded={() => setPlaying(false)}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
        />
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#F5F5F7]">{song.title}</h1>
            <p className="mt-0.5 text-xs text-[#A1A1A6]">
              {song.artist || song.original_filename} · {formatTime(song.duration)} ·{" "}
              {song.sample_rate} Hz · {song.file_format.toUpperCase()}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-full bg-[#161618] p-1 ring-1 ring-white/[0.08]">
              <Link
                href={`/studio?id=${song.id}`}
                className="rounded-full bg-[#2C2C2E] px-3.5 py-1 text-xs font-medium text-white shadow-sm"
              >
                Chords
              </Link>
              <Link
                href={`/stems?id=${song.id}`}
                className="inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-xs font-medium text-[#A1A1A6] hover:text-white"
              >
                <Layers className="h-3 w-3" />
                Stems
              </Link>
              <Link
                href={`/sheet?id=${song.id}`}
                className="inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-xs font-medium text-[#A1A1A6] hover:text-white"
              >
                <FileText className="h-3 w-3" />
                Sheet
              </Link>
            </div>

            <button
              onClick={triggerAnalysis}
              disabled={Boolean(job && ["queued", "processing"].includes(job.status))}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#161618] px-3.5 py-1.5 text-xs font-medium text-[#F5F5F7] ring-1 ring-white/[0.1] hover:bg-[#232326] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5 text-purple-400" />
              {analysis ? "Re-analyze" : "Analyze Chords"}
            </button>
          </div>
        </div>

        {job && ["queued", "processing", "failed"].includes(job.status) && (
          <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#F5F5F7]">
                {job.status === "failed" ? `Analysis Failed: ${job.error_message}` : job.stage_message || "Analyzing..."}
              </span>
              <span className="font-mono text-purple-400">{job.progress}%</span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0A0A0C]">
              <div
                className={`h-full transition-all ${job.status === "failed" ? "bg-rose-500" : "bg-purple-500"}`}
                style={{ width: `${job.progress}%` }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          <div className="lg:col-span-8 rounded-2xl bg-[#161618] p-5 sm:p-6 ring-1 ring-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-center justify-between sm:justify-start gap-6 sm:gap-7">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-widest text-[#A1A1A6]">
                  Now Playing
                </div>
                <div className="mt-1 font-mono text-4xl sm:text-5xl font-bold text-[#F5F5F7] tracking-tight">
                  {dispActiveChord}
                </div>
                {activeChord && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
                    {activeChord.confidence < 0.5 && !activeChord.manually_edited ? (
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <AlertTriangle className="h-3 w-3" />
                        Uncertain ({Math.round(activeChord.confidence * 100)}%)
                      </span>
                    ) : (
                      <span className="text-[#A1A1A6]">
                        Confidence {Math.round(activeChord.confidence * 100)}%
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="h-14 w-px bg-white/[0.08]" />

              <div>
                <div className="text-[10px] font-semibold uppercase tracking-widest text-[#A1A1A6]">
                  Up Next
                </div>
                <div className="mt-1 font-mono text-2xl font-semibold text-[#F5F5F7]">{dispNextChord}</div>
                <div className="mt-1.5 flex items-center gap-2.5 text-xs font-mono text-[#A1A1A6]">
                  {upcomingChords.slice(1).map((uc) => (
                    <span key={uc.id}>{transposeChord(uc.chord_name, shapeShift, preferFlats)}</span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-6 text-right">
              <div>
                <div className="text-[10px] uppercase tracking-widest text-[#A1A1A6]">Key</div>
                <div className="mt-0.5 font-mono text-lg font-semibold text-[#F5F5F7]">{displayKey}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-widest text-[#A1A1A6]">BPM</div>
                <div className="mt-0.5 font-mono text-lg font-semibold text-[#F5F5F7] tabular-nums">
                  {analysis ? Math.round(analysis.bpm) : "—"}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-widest text-[#A1A1A6]">Meter</div>
                <div className="mt-0.5 font-mono text-lg font-semibold text-[#F5F5F7]">
                  {analysis?.time_signature || "4/4"}
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-4">
            <TransposeControls
              originalKey={origKey}
              semitones={semitones}
              capo={capo}
              onSemitonesChange={setSemitones}
              onCapoChange={setCapo}
              onReset={() => {
                setSemitones(0);
                setCapo(0);
              }}
            />
          </div>
        </div>

        <WaveformTimeline
          peaks={song.waveform_peaks}
          duration={song.duration}
          currentTime={currentTime}
          chords={chords}
          beats={analysis?.beats || []}
          downbeats={analysis?.downbeats || []}
          loopStart={loopStart}
          loopEnd={loopEnd}
          loopActive={loopActive}
          semitones={semitones}
          capo={capo}
          originalKey={origKey}
          selectedChordId={selectedChordId}
          onSeek={seekTo}
          onSelectChord={(c) => setSelectedChordId(c.id)}
        />

        <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => jumpChord(-1)}
              className="rounded-full bg-[#232326] p-2 text-[#F5F5F7] hover:bg-[#2C2C2E]"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              onClick={togglePlay}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-purple-600 text-white hover:bg-purple-500 shadow-lg shadow-purple-500/20 transition-colors"
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
            </button>
            <button
              onClick={() => jumpChord(1)}
              className="rounded-full bg-[#232326] p-2 text-[#F5F5F7] hover:bg-[#2C2C2E]"
            >
              <SkipForward className="h-4 w-4" />
            </button>
            <span className="ml-2 font-mono text-xs text-[#A1A1A6] tabular-nums">
              {formatTime(currentTime)} / {formatTime(song.duration)}
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-full bg-[#0A0A0C] p-1 ring-1 ring-white/[0.08]">
            {[0.5, 0.75, 0.85, 1.0, 1.25].map((rate) => (
              <button
                key={rate}
                onClick={() => setPlaybackRate(rate)}
                className={`rounded-full px-2.5 py-1 font-mono text-xs transition-colors ${
                  playbackRate === rate
                    ? "bg-purple-600 text-white font-semibold"
                    : "text-[#A1A1A6] hover:text-white"
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setLoopStart(currentTime)}
              className="rounded-full bg-[#232326] px-3 py-1.5 font-mono text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
            >
              A {loopStart !== null ? `(${formatTime(loopStart)})` : ""}
            </button>
            <button
              onClick={() => {
                setLoopEnd(currentTime);
                setLoopActive(true);
              }}
              className="rounded-full bg-[#232326] px-3 py-1.5 font-mono text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
            >
              B {loopEnd !== null ? `(${formatTime(loopEnd)})` : ""}
            </button>
            <button
              onClick={() => setLoopActive((v) => !v)}
              disabled={loopStart === null || loopEnd === null}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
                loopActive ? "bg-purple-600 text-white" : "bg-[#232326] text-[#A1A1A6] hover:text-white"
              }`}
            >
              <Repeat className="h-3.5 w-3.5" />
              Loop
            </button>
            {loopStart !== null && loopEnd !== null && (
              <button
                onClick={() => {
                  setLoopStart(null);
                  setLoopEnd(null);
                  setLoopActive(false);
                }}
                className="px-2 text-xs text-[#A1A1A6] hover:text-rose-400"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-[#A1A1A6]" />
            <input
              type="range"
              min="0"
              max="1"
              step="0.02"
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              className="w-20 accent-purple-500"
              aria-label="Master Volume"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 rounded-2xl bg-[#161618] p-5 ring-1 ring-white/[0.08]">
            <div className="mb-3.5 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#A1A1A6]">
                Chord Progression ({chords.length})
              </h2>
              <span className="text-[11px] text-[#A1A1A6]">Click any chord to seek &amp; edit</span>
            </div>

            {chords.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#A1A1A6]">
                No chord analysis yet. Click &ldquo;Analyze Chords&rdquo; above to begin.
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 max-h-[460px] overflow-y-auto pr-1">
                {chords.map((c: ChordEvent) => {
                  const isActive = currentTime >= c.start_time && currentTime < c.end_time;
                  const isSelected = c.id === selectedChordId;
                  const disp = transposeChord(c.chord_name, shapeShift, preferFlats);
                  return (
                    <button
                      key={c.id}
                      onClick={() => {
                        seekTo(c.start_time);
                        setSelectedChordId(c.id);
                      }}
                      className={`rounded-xl p-2.5 text-left transition-all ${
                        isActive
                          ? "bg-purple-600 text-white shadow-md shadow-purple-500/20"
                          : isSelected
                          ? "bg-[#2C2C2E] ring-1 ring-purple-400"
                          : "bg-[#232326] ring-1 ring-white/[0.05] hover:bg-[#2C2C2E]"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-sm font-bold">{disp}</span>
                        {c.manually_edited && (
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" title="Edited" />
                        )}
                      </div>
                      <div
                        className={`mt-1 flex items-center justify-between text-[10px] font-mono ${
                          isActive ? "text-purple-100" : "text-[#A1A1A6]"
                        }`}
                      >
                        <span>{formatTime(c.start_time)}</span>
                        <span>{Math.round(c.confidence * 100)}%</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-4">
            <ChordDiagram chordName={dispActiveChord === "—" ? "" : dispActiveChord} capo={capo} />

            <ChordEditorPanel
              songId={song.id}
              selectedChord={selectedChord}
              nextChord={selectedNextChord}
              currentTime={currentTime}
              duration={song.duration}
              onUpdated={loadSongAndAnalysis}
            />

            <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1A6]">
                  Saved Practice Loops
                </span>
                {loopStart !== null && loopEnd !== null && loopEnd > loopStart && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Loop name..."
                      value={loopName}
                      onChange={(e) => setLoopName(e.target.value)}
                      className="w-28 rounded-xl bg-[#0A0A0C] px-2.5 py-1 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
                    />
                    <button
                      onClick={handleSaveLoop}
                      className="inline-flex items-center gap-1 rounded-full bg-purple-600 px-3 py-1 text-xs font-semibold text-white hover:bg-purple-500"
                    >
                      <Bookmark className="h-3 w-3" />
                      Save
                    </button>
                  </div>
                )}
              </div>

              {loops.length === 0 ? (
                <p className="text-xs text-[#A1A1A6]">Set A and B markers above to save a loop.</p>
              ) : (
                <div className="space-y-1.5">
                  {loops.map((lp) => (
                    <div
                      key={lp.id}
                      className="flex items-center justify-between rounded-xl bg-[#232326] px-3 py-2 text-xs"
                    >
                      <button
                        onClick={() => {
                          setLoopStart(lp.start_time);
                          setLoopEnd(lp.end_time);
                          setLoopActive(true);
                          seekTo(lp.start_time);
                        }}
                        className="text-left hover:text-purple-400"
                      >
                        <span className="font-medium text-[#F5F5F7]">{lp.loop_name}</span>
                        <span className="ml-2 font-mono text-[#A1A1A6]">
                          {formatTime(lp.start_time)} – {formatTime(lp.end_time)}
                        </span>
                      </button>
                      <button
                        onClick={async () => {
                          await deleteLoop(song.id, lp.id);
                          setLoops((prev) => prev.filter((x) => x.id !== lp.id));
                        }}
                        className="text-[#A1A1A6] hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
