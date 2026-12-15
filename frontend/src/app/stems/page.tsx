"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Download,
  FileText,
  Layers,
  Loader2,
  Pause,
  Play,
  Repeat,
  Volume2,
} from "lucide-react";
import NavHeader from "@/components/NavHeader";
import {
  formatTime,
  getCapabilities,
  getJob,
  getSong,
  listStems,
  resolveStemAudioUrl,
  startSeparation,
} from "@/lib/api";
import { renderStemMixToWav } from "@/lib/audioEngine";
import type { Job, Song, StemAsset, SystemCapabilities } from "@/lib/types";

interface TrackMixState {
  volume: number;
  muted: boolean;
  solo: boolean;
}

export default function StemMixerPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#000000]" />}>
      <StemMixerInner />
    </Suspense>
  );
}

function StemMixerInner() {
  const params = useSearchParams();
  const songId = params.get("id") || "";

  const [song, setSong] = useState<Song | null>(null);
  const [stems, setStems] = useState<StemAsset[]>([]);
  const [stemUrls, setStemUrls] = useState<Record<string, string>>({});
  const [caps, setCaps] = useState<SystemCapabilities | null>(null);
  const [job, setJob] = useState<Job | null>(null);

  const [mode, setMode] = useState<"4stem" | "6stem">("4stem");
  const [provider, setProvider] = useState<"auto" | "demucs" | "spectral" | "stemconsole">("auto");
  const [loading, setLoading] = useState(true);
  const [mixdownBusy, setMixdownBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const [mixState, setMixState] = useState<Record<string, TrackMixState>>({});
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [loopActive, setLoopActive] = useState(false);

  const loadData = useCallback(async () => {
    if (!songId) {
      setLoading(false);
      setError("No song ID specified.");
      return;
    }
    try {
      const [s, stList, c] = await Promise.all([
        getSong(songId),
        listStems(songId),
        getCapabilities().catch(() => null),
      ]);
      setSong(s);
      setStems(stList);
      if (c) setCaps(c);

      const urlMap: Record<string, string> = {};
      for (const st of stList) {
        urlMap[st.id] = await resolveStemAudioUrl(songId, st.id);
      }
      setStemUrls(urlMap);

      setMixState((prev) => {
        const next: Record<string, TrackMixState> = {};
        for (const st of stList) {
          next[st.id] = prev[st.id] || { volume: 0.9, muted: false, solo: false };
        }
        return next;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load stems");
    } finally {
      setLoading(false);
    }
  }, [songId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!job || ["completed", "failed", "cancelled"].includes(job.status)) return;
    const timer = setInterval(async () => {
      try {
        const updated = await getJob(job.id);
        setJob(updated);
        if (updated.status === "completed") {
          await loadData();
        }
      } catch {
        // ignore
      }
    }, 600);
    return () => clearInterval(timer);
  }, [job, loadData]);

  useEffect(() => {
    const anySolo = Object.values(mixState).some((m) => m.solo);
    for (const st of stems) {
      const el = audioRefs.current[st.id];
      const state = mixState[st.id];
      if (!el || !state) continue;
      const audible = anySolo ? state.solo && !state.muted : !state.muted;
      el.volume = audible ? state.volume : 0;
      el.playbackRate = playbackRate;
      (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    }
  }, [mixState, stems, playbackRate]);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      if (stems.length > 0) {
        const master = audioRefs.current[stems[0].id];
        if (master) {
          const t = master.currentTime;
          setCurrentTime(t);
          if (loopActive && loopStart !== null && loopEnd !== null && loopEnd > loopStart) {
            if (t >= loopEnd || t < loopStart - 0.15) {
              for (const st of stems) {
                const el = audioRefs.current[st.id];
                if (el) el.currentTime = loopStart;
              }
            }
          }
          for (let i = 1; i < stems.length; i++) {
            const el = audioRefs.current[stems[i].id];
            if (el && Math.abs(el.currentTime - t) > 0.035) {
              el.currentTime = t;
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    if (playing) rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, stems, loopActive, loopStart, loopEnd]);

  function togglePlay() {
    if (stems.length === 0) return;
    if (playing) {
      for (const st of stems) audioRefs.current[st.id]?.pause();
      setPlaying(false);
    } else {
      const masterTime = audioRefs.current[stems[0].id]?.currentTime || currentTime;
      for (const st of stems) {
        const target = audioRefs.current[st.id];
        if (target) {
          target.currentTime = masterTime;
          target.play().catch(() => {});
        }
      }
      setPlaying(true);
    }
  }

  function seekAll(t: number) {
    const clamped = Math.max(0, Math.min(song?.duration || 0, t));
    for (const st of stems) {
      const el = audioRefs.current[st.id];
      if (el) el.currentTime = clamped;
    }
    setCurrentTime(clamped);
  }

  async function handleSeparate() {
    setError(null);
    try {
      const j = await startSeparation(songId, mode, provider);
      setJob(j);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to start stem separation");
    }
  }

  async function handleDownloadMix() {
    if (!song || stems.length === 0) return;
    setMixdownBusy(true);
    setError(null);
    try {
      const anySolo = Object.values(mixState).some((m) => m.solo);
      const activeTracks = stems
        .filter((st) => {
          const m = mixState[st.id];
          return m && (anySolo ? m.solo && !m.muted : !m.muted) && m.volume > 0 && stemUrls[st.id];
        })
        .map((st) => ({
          url: stemUrls[st.id],
          gain: mixState[st.id].volume,
        }));

      const blob = await renderStemMixToWav(activeTracks, stems[0].sample_rate || 44100);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${song.title}-custom-mix.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Mixdown failed");
    } finally {
      setMixdownBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-[#000000]">
        <NavHeader />
        <div className="flex flex-1 items-center justify-center text-sm text-[#A1A1A6]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-purple-400" />
          Loading Stem Mixer...
        </div>
      </div>
    );
  }

  if (!song) {
    return (
      <div className="min-h-screen flex flex-col bg-[#000000]">
        <NavHeader />
        <div className="p-10 text-center text-rose-400">{error || "Song not found."}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <NavHeader />

      {stems.map((st) =>
        stemUrls[st.id] ? (
          <audio
            key={st.id}
            ref={(el) => {
              audioRefs.current[st.id] = el;
            }}
            src={stemUrls[st.id]}
            preload="auto"
            onEnded={() => setPlaying(false)}
          />
        ) : null
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#F5F5F7]">{song.title} — Stems</h1>
            <p className="mt-0.5 text-xs text-[#A1A1A6]">
              Isolate instruments, mute/solo tracks to practice along, and download stems or custom mixes.
            </p>
          </div>
          <div className="inline-flex rounded-full bg-[#161618] p-1 ring-1 ring-white/[0.08]">
            <Link
              href={`/studio?id=${song.id}`}
              className="rounded-full px-3.5 py-1 text-xs font-medium text-[#A1A1A6] hover:text-white"
            >
              Chords
            </Link>
            <Link
              href={`/stems?id=${song.id}`}
              className="inline-flex items-center gap-1 rounded-full bg-[#2C2C2E] px-3.5 py-1 text-xs font-medium text-white shadow-sm"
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
        </div>

        <div className="rounded-2xl bg-[#161618] p-5 ring-1 ring-white/[0.08] flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-[#A1A1A6]">Mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as "4stem" | "6stem")}
                className="rounded-xl bg-[#0A0A0C] px-3 py-2 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
              >
                <option value="4stem">4-Stem (Vocals, Drums, Bass, Other)</option>
                <option value="6stem" disabled={!caps?.stem_providers.demucs && !caps?.stem_providers.stemconsole}>
                  6-Stem (+ Guitar, Piano — Experimental)
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-[#A1A1A6]">Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as "auto" | "demucs" | "spectral" | "stemconsole")}
                className="rounded-xl bg-[#0A0A0C] px-3 py-2 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
              >
                <option value="auto">Auto ({caps?.stem_providers.demucs ? "Demucs Neural" : "On-Device DSP"})</option>
                {caps?.stem_providers.demucs && <option value="demucs">Demucs (Local Neural)</option>}
                <option value="spectral">Spectral DSP</option>
              </select>
            </div>

            <button
              onClick={handleSeparate}
              disabled={Boolean(job && ["queued", "processing"].includes(job.status))}
              className="inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
            >
              <Layers className="h-3.5 w-3.5" />
              {stems.length > 0 ? "Re-separate Stems" : "Separate Instruments"}
            </button>
          </div>

          <div className="max-w-md text-[11px] text-[#A1A1A6] flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-purple-400 mt-0.5" />
            <span>
              Source separation from a finished mix may exhibit harmonic bleed or phase artifacts.
              {!caps?.stem_providers.demucs &&
                " Running 100% on-device 4-stem DSP separation."}
            </span>
          </div>
        </div>

        {job && ["queued", "processing", "failed"].includes(job.status) && (
          <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#F5F5F7]">
                {job.status === "failed" ? `Separation Failed: ${job.error_message}` : job.stage_message}
              </span>
              <span className="font-mono text-purple-400">{job.progress}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#0A0A0C]">
              <div className="h-full bg-purple-500 transition-all" style={{ width: `${job.progress}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-300 ring-1 ring-rose-500/30">
            {error}
          </div>
        )}

        {stems.length > 0 && (
          <>
            <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
                <button
                  onClick={togglePlay}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-purple-600 text-white hover:bg-purple-500"
                >
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                </button>
                <span className="font-mono text-xs text-[#F5F5F7] tabular-nums">
                  {formatTime(currentTime)} / {formatTime(song.duration)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={song.duration || 1}
                  step={0.05}
                  value={currentTime}
                  onChange={(e) => seekAll(Number(e.target.value))}
                  className="flex-1 min-w-[140px] sm:w-64 accent-purple-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-full bg-[#0A0A0C] p-1 ring-1 ring-white/[0.08]">
                  {[0.5, 0.75, 1.0, 1.25].map((r) => (
                    <button
                      key={r}
                      onClick={() => setPlaybackRate(r)}
                      className={`rounded-full px-2.5 py-1 font-mono text-xs ${
                        playbackRate === r ? "bg-purple-600 text-white font-semibold" : "text-[#A1A1A6]"
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => setLoopStart(currentTime)}
                  className="rounded-full bg-[#232326] px-3 py-1.5 font-mono text-xs text-[#F5F5F7]"
                >
                  A
                </button>
                <button
                  onClick={() => {
                    setLoopEnd(currentTime);
                    setLoopActive(true);
                  }}
                  className="rounded-full bg-[#232326] px-3 py-1.5 font-mono text-xs text-[#F5F5F7]"
                >
                  B
                </button>
                <button
                  onClick={() => setLoopActive((v) => !v)}
                  disabled={loopStart === null || loopEnd === null}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs disabled:opacity-40 ${
                    loopActive ? "bg-purple-600 text-white" : "bg-[#232326] text-[#A1A1A6]"
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                </button>

                <button
                  onClick={handleDownloadMix}
                  disabled={mixdownBusy}
                  className="inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
                >
                  {mixdownBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Download Mix
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {stems.map((st) => {
                const state = mixState[st.id] || { volume: 0.9, muted: false, solo: false };
                const anySolo = Object.values(mixState).some((m) => m.solo);
                const isAudible = anySolo ? state.solo && !state.muted : !state.muted;

                return (
                  <div
                    key={st.id}
                    className={`rounded-2xl p-4 ring-1 ring-white/[0.08] transition-all ${
                      isAudible ? "bg-[#161618]" : "bg-[#0E0E10] opacity-55"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="w-36">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold capitalize text-[#F5F5F7]">
                            {st.instrument_name}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-[#A1A1A6]">
                          {st.model_name} · {st.sample_rate} Hz
                        </div>
                      </div>

                      <div
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const ratio = (e.clientX - rect.left) / rect.width;
                          seekAll(ratio * song.duration);
                        }}
                        className="relative flex h-12 flex-1 min-w-[180px] cursor-pointer items-center gap-[1.5px] overflow-hidden rounded-xl bg-[#0A0A0C] px-2 ring-1 ring-white/[0.06]"
                      >
                        {st.waveform_peaks.slice(0, 120).map((pk, idx) => (
                          <div
                            key={idx}
                            style={{ height: `${Math.max(10, pk * 88)}%` }}
                            className={`flex-1 rounded-full ${isAudible ? "bg-purple-500/75" : "bg-neutral-700"}`}
                          />
                        ))}
                        {song.duration > 0 && (
                          <div
                            style={{ left: `${(currentTime / song.duration) * 100}%` }}
                            className="absolute top-0 bottom-0 w-0.5 bg-white"
                          />
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            setMixState((prev) => ({
                              ...prev,
                              [st.id]: { ...state, muted: !state.muted },
                            }))
                          }
                          className={`rounded-full px-3 py-1 text-xs font-bold ${
                            state.muted ? "bg-rose-500 text-white" : "bg-[#232326] text-[#A1A1A6] hover:text-white"
                          }`}
                        >
                          M
                        </button>
                        <button
                          onClick={() =>
                            setMixState((prev) => ({
                              ...prev,
                              [st.id]: { ...state, solo: !state.solo },
                            }))
                          }
                          className={`rounded-full px-3 py-1 text-xs font-bold ${
                            state.solo ? "bg-purple-600 text-white" : "bg-[#232326] text-[#A1A1A6] hover:text-white"
                          }`}
                        >
                          S
                        </button>

                        <div className="flex items-center gap-1.5 px-1">
                          <Volume2 className="h-3.5 w-3.5 text-[#A1A1A6]" />
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.02"
                            value={state.volume}
                            onChange={(e) =>
                              setMixState((prev) => ({
                                ...prev,
                                [st.id]: { ...state, volume: Number(e.target.value) },
                              }))
                            }
                            className="w-20 accent-purple-500"
                          />
                        </div>

                        {stemUrls[st.id] && (
                          <a
                            href={stemUrls[st.id]}
                            download={`${song.title}-${st.instrument_name}.wav`}
                            className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
