"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Check,
  Copy,
  Mic,
  MonitorSpeaker,
  PlayCircle,
  Printer,
  Repeat,
  Save,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import NavHeader from "@/components/NavHeader";
import TransposeControls from "@/components/TransposeControls";
import ChordDiagram from "@/components/ChordDiagram";
import { type YouTubeTimedChord } from "@/lib/localStore";
import { formatTime, getYouTubeSession, saveYouTubeSession } from "@/lib/api";
import {
  SHARP_NOTES,
  parseChordProBlocks,
  renderAlignedPlainText,
  shouldPreferFlats,
  transposeChord,
  transposeChordProClient,
  transposeKey,
} from "@/lib/musicTheory";
import { RealtimeChordDetector, type RealtimeChordTick } from "@/lib/realtimeChordDetector";

function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (url.hostname.includes("youtu.be")) {
      return url.pathname.replace("/", "").slice(0, 11) || null;
    }
    if (url.searchParams.get("v")) {
      return url.searchParams.get("v")!.slice(0, 11);
    }
    const m = url.pathname.match(/\/(shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
    if (m) return m[2];
  } catch {
    // ignore invalid URL
  }
  return null;
}

function renderChordPillLine(chordLine: string) {
  if (!chordLine) return null;
  const tokens: { text: string; isChord: boolean }[] = [];
  const regex = /(\S+|\s+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(chordLine)) !== null) {
    tokens.push({ text: match[0], isChord: !/^\s+$/.test(match[0]) });
  }
  return (
    <div className="font-mono leading-none mb-1 whitespace-pre select-none">
      {tokens.map((tok, i) =>
        tok.isChord ? (
          <span
            key={i}
            className="inline-block rounded bg-neutral-200/90 px-1 py-0.5 font-bold text-neutral-900 text-[0.92em]"
          >
            {tok.text}
          </span>
        ) : (
          <span key={i}>{tok.text}</span>
        )
      )}
    </div>
  );
}

interface YTPlayer {
  getCurrentTime: () => number;
  getPlayerState?: () => number;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

export default function YouTubePracticePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#000000]" />}>
      <YouTubePracticeInner />
    </Suspense>
  );
}

function YouTubePracticeInner() {
  const params = useSearchParams();
  const initialUrl = params.get("v") || "";
  const initialTitle = params.get("title") || "";
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [videoId, setVideoId] = useState<string | null>(() => extractYouTubeId(initialUrl));

  const playerRef = useRef<YTPlayer | null>(null);
  const detectorRef = useRef<RealtimeChordDetector | null>(null);
  const activePillRef = useRef<HTMLButtonElement>(null);
  const containerId = "sonoriff-yt-player";

  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [loopActive, setLoopActive] = useState(false);

  // Real-time detection & timeline
  const [listeningMode, setListeningMode] = useState<"off" | "tab" | "mic">("off");
  const [keyLock, setKeyLock] = useState<string>("auto");
  const [detectedKey, setDetectedKey] = useState<string>("C");
  const [liveChord, setLiveChord] = useState<string>("—");
  const [liveConfidence, setLiveConfidence] = useState<number>(0);
  const [liveChroma, setLiveChroma] = useState<number[]>(new Array(12).fill(0));
  const [recordedChords, setRecordedChords] = useState<YouTubeTimedChord[]>([]);
  const [listenError, setListenError] = useState<string | null>(null);

  const [title, setTitle] = useState(initialTitle || "YouTube Song");
  const [chordproText, setChordproText] = useState(
    "{title: YouTube Song}\n{key: C}\n\n{comment: Chorus 1}\n[C]Click 'Capture Tab Audio' or 'Mic Listen' [G]while playing [Am]to detect chords live [F]\n"
  );
  const [semitones, setSemitones] = useState(0);
  const [capo, setCapo] = useState(0);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!videoId) return;
    getYouTubeSession(videoId)
      .then((rec) => {
        if (rec) {
          setTitle(rec.title);
          setChordproText(rec.chordpro_content);
          if (rec.chords) setRecordedChords(rec.chords);
        }
      })
      .catch(() => {});
  }, [videoId]);

  useEffect(() => {
    return () => {
      detectorRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!videoId) return;
    let cancelled = false;

    const initPlayer = () => {
      if (cancelled) return;
      const YT = (window as unknown as { YT?: { Player: new (id: string, opts: unknown) => YTPlayer } }).YT;
      if (!YT?.Player) return;
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore
        }
      }
      playerRef.current = new YT.Player(containerId, {
        videoId,
        playerVars: { modestbranding: 1, rel: 0, playsinline: 1 },
      });
    };

    const win = window as unknown as {
      YT?: { Player?: unknown };
      onYouTubeIframeAPIReady?: () => void;
    };

    if (win.YT?.Player) {
      initPlayer();
    } else {
      win.onYouTubeIframeAPIReady = initPlayer;
      if (!document.getElementById("yt-iframe-api")) {
        const tag = document.createElement("script");
        tag.id = "yt-iframe-api";
        tag.src = "https://www.youtube.com/iframe_api";
        document.body.appendChild(tag);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [videoId]);

  // Poll YouTube player timestamp & enforce A/B loop
  useEffect(() => {
    if (!videoId) return;
    const timer = setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== "function") return;
      const t = p.getCurrentTime();
      setCurrentTime(t);
      if (loopActive && loopStart !== null && loopEnd !== null && loopEnd > loopStart) {
        if (t >= loopEnd || t < loopStart - 0.3) {
          p.seekTo(loopStart, true);
        }
      }
    }, 180);
    return () => clearInterval(timer);
  }, [videoId, loopActive, loopStart, loopEnd]);

  function handleLoadVideo(e: React.FormEvent) {
    e.preventDefault();
    const id = extractYouTubeId(urlInput);
    if (id) {
      setRecordedChords([]);
      setVideoId(id);
    }
  }

  function handleRate(r: number) {
    setPlaybackRate(r);
    try {
      playerRef.current?.setPlaybackRate(r);
    } catch {
      // ignore
    }
  }

  function handleDetectorTick(tick: RealtimeChordTick) {
    setLiveChord(tick.chord);
    setLiveConfidence(tick.confidence);
    setLiveChroma(tick.chroma);
    setDetectedKey(tick.detectedKey);

    const p = playerRef.current;
    const ytTime = p && typeof p.getCurrentTime === "function" ? p.getCurrentTime() : 0;
    const isPlaying = p && typeof p.getPlayerState === "function" ? p.getPlayerState() === 1 : true;
    if (!isPlaying || tick.chord === "N") return;

    setRecordedChords((prev) => {
      const t = Number(ytTime.toFixed(2));
      const last = prev[prev.length - 1];
      if (last && last.chord_name === tick.chord && t >= last.start_time && t - last.end_time < 1.0) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...last,
          end_time: Math.max(last.end_time, Number((t + 0.2).toFixed(2))),
          confidence: Number(((last.confidence + tick.confidence) / 2).toFixed(2)),
        };
        return updated;
      }
      if (last && t < last.start_time) {
        return prev;
      }
      return [
        ...prev,
        {
          id: crypto.randomUUID(),
          start_time: t,
          end_time: Number((t + 0.5).toFixed(2)),
          chord_name: tick.chord,
          confidence: tick.confidence,
        },
      ];
    });
  }

  async function startListening(mode: "tab" | "mic") {
    setListenError(null);
    detectorRef.current?.stop();
    const det = new RealtimeChordDetector();
    det.setKeyLock(keyLock === "auto" ? null : keyLock);
    detectorRef.current = det;
    try {
      if (mode === "tab") {
        await det.startTabAudio(handleDetectorTick, () => setListeningMode("off"));
      } else {
        await det.startMicrophone(handleDetectorTick);
      }
      setListeningMode(mode);
    } catch (err: unknown) {
      setListenError(err instanceof Error ? err.message : "Could not start audio capture");
      setListeningMode("off");
    }
  }

  function handleKeyLockChange(val: string) {
    setKeyLock(val);
    detectorRef.current?.setKeyLock(val === "auto" ? null : val);
  }

  function stopListening() {
    detectorRef.current?.stop();
    setListeningMode("off");
  }

  const origKey = useMemo(() => {
    const m = chordproText.match(/\{key:\s*([^}]+)\}/i);
    return m ? m[1].trim() : "C";
  }, [chordproText]);

  const displayKey = transposeKey(origKey, semitones);
  const preferFlats = shouldPreferFlats(displayKey);
  const shapeShift = semitones - capo;

  const activeRecorded = useMemo(
    () => recordedChords.find((c) => currentTime >= c.start_time && currentTime <= c.end_time) || null,
    [recordedChords, currentTime]
  );

  const displayedNowChord = useMemo(() => {
    const raw = listeningMode !== "off" ? liveChord : activeRecorded?.chord_name || "—";
    if (!raw || raw === "—" || raw === "N") return raw;
    return transposeChord(raw, shapeShift, preferFlats);
  }, [listeningMode, liveChord, activeRecorded, shapeShift, preferFlats]);

  useEffect(() => {
    if (activePillRef.current) {
      activePillRef.current.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }, [activeRecorded?.id]);

  const transposedPro = useMemo(
    () => transposeChordProClient(chordproText, semitones, capo),
    [chordproText, semitones, capo]
  );

  const previewBlocks = useMemo(() => parseChordProBlocks(transposedPro, true), [transposedPro]);

  function handleGenerateSheetFromChords() {
    if (recordedChords.length === 0) return;
    const sheetKey = keyLock !== "auto" ? keyLock : detectedKey || origKey;
    const lines = [`{title: ${title}}`, `{key: ${sheetKey}}`, "", "{comment: Detected Progression}"];
    for (let i = 0; i < recordedChords.length; i += 4) {
      lines.push(recordedChords.slice(i, i + 4).map((c) => `[${c.chord_name}]`).join("  "));
    }
    setChordproText(lines.join("\n") + "\n");
  }

  async function handleSaveSession() {
    if (!videoId) return;
    await saveYouTubeSession(videoId, {
      title,
      chordpro_content: chordproText,
      chords: recordedChords,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(`${title}\n\n${renderAlignedPlainText(previewBlocks)}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <NavHeader />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-5">
        {/* Header + URL Input */}
        <div className="no-print flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#F5F5F7] flex items-center gap-2">
              <PlayCircle className="h-5 w-5 text-purple-400" />
              YouTube Live Chord Studio
            </h1>
            <p className="mt-0.5 text-xs text-[#A1A1A6]">
              Stream any YouTube video and detect chords in real time—just like Chordify.
            </p>
          </div>

          <form onSubmit={handleLoadVideo} className="flex w-full md:w-auto items-center gap-2">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Paste YouTube URL or Video ID..."
              className="flex-1 md:w-80 rounded-full bg-[#161618] px-4 py-2 text-xs text-[#F5F5F7] placeholder:text-neutral-500 ring-1 ring-white/[0.1] focus:ring-purple-500 focus:outline-none"
            />
            <button
              type="submit"
              className="shrink-0 rounded-full bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
            >
              Load Video
            </button>
          </form>
        </div>

        {/* Real-Time Chordify Control Bar */}
        {videoId && (
          <div className="no-print rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {listeningMode === "off" ? (
                  <>
                    <button
                      onClick={() => startListening("tab")}
                      className="inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                    >
                      <MonitorSpeaker className="h-3.5 w-3.5" />
                      Capture Tab Audio (PC)
                    </button>
                    <button
                      onClick={() => startListening("mic")}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#232326] px-4 py-2 text-xs font-semibold text-[#F5F5F7] ring-1 ring-white/[0.1] hover:bg-[#2C2C2E]"
                    >
                      <Mic className="h-3.5 w-3.5 text-purple-400" />
                      Mic Listen (Mobile/PC)
                    </button>
                  </>
                ) : (
                  <button
                    onClick={stopListening}
                    className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Stop {listeningMode === "tab" ? "Tab Capture" : "Mic"}
                  </button>
                )}

                <label className="inline-flex items-center gap-1.5 rounded-full bg-[#0A0A0C] px-3 py-1.5 text-xs text-[#A1A1A6] ring-1 ring-white/[0.08]">
                  <span>Scale / Key:</span>
                  <select
                    value={keyLock}
                    onChange={(e) => handleKeyLockChange(e.target.value)}
                    className="bg-transparent font-mono font-semibold text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="auto" className="bg-[#161618]">
                      {listeningMode !== "off" ? `Auto (${detectedKey})` : "Auto Key"}
                    </option>
                    <optgroup label="Major Keys" className="bg-[#161618]">
                      {["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].map((k) => (
                        <option key={k} value={k} className="bg-[#161618]">
                          {k} Major
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Minor Keys" className="bg-[#161618]">
                      {["Am", "Bm", "Cm", "Dm", "Em", "F#m", "Gm"].map((k) => (
                        <option key={k} value={k} className="bg-[#161618]">
                          {k}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>

                {recordedChords.length > 0 && (
                  <>
                    <button
                      onClick={handleGenerateSheetFromChords}
                      className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
                    >
                      <Wand2 className="h-3.5 w-3.5 text-purple-400" />
                      Send to Sheet
                    </button>
                    <button
                      onClick={() => setRecordedChords([])}
                      className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#A1A1A6] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  </>
                )}
              </div>

              {/* Live Now Playing Chord + 12-note Chroma Visualizer */}
              <div className="flex items-center gap-5">
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-widest text-[#A1A1A6]">
                    {listeningMode !== "off" ? "Live Detected" : "Timeline Chord"}
                  </div>
                  <div className="font-mono text-3xl font-bold text-[#F5F5F7] leading-none mt-1">
                    {displayedNowChord}
                  </div>
                  {listeningMode !== "off" && (
                    <div className="mt-1 text-[10px] text-[#A1A1A6]">
                      Conf {Math.round(liveConfidence * 100)}%
                    </div>
                  )}
                </div>

                {/* 12-bin Chroma Bars */}
                <div className="hidden sm:flex items-end gap-1 h-10 rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 ring-1 ring-white/[0.06]">
                  {SHARP_NOTES.map((note, idx) => (
                    <div key={note} className="flex flex-col items-center gap-0.5 w-3">
                      <div className="w-2 h-6 flex items-end bg-white/[0.04] rounded-sm overflow-hidden">
                        <div
                          className="w-full bg-purple-500 transition-all duration-100"
                          style={{ height: `${Math.round((liveChroma[idx] || 0) * 100)}%` }}
                        />
                      </div>
                      <span className="text-[7px] font-mono text-[#A1A1A6]">{note}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {listenError && (
              <div className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-300 ring-1 ring-rose-500/30">
                {listenError}
              </div>
            )}

            {/* Synchronized Auto-Scrolling Chordify Timeline */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1 scroll-smooth border-t border-white/[0.06]">
              {recordedChords.length === 0 ? (
                <div className="w-full py-2 text-center text-xs text-[#A1A1A6]">
                  Play the YouTube video and click <strong className="text-white">Capture Tab Audio</strong> (PC) or{" "}
                  <strong className="text-white">Mic Listen</strong> (Phone) to build the live chord timeline.
                </div>
              ) : (
                recordedChords.map((c) => {
                  const isActive = c.id === activeRecorded?.id;
                  const disp = transposeChord(c.chord_name, shapeShift, preferFlats);
                  return (
                    <button
                      key={c.id}
                      ref={isActive ? activePillRef : undefined}
                      onClick={() => playerRef.current?.seekTo(c.start_time, true)}
                      className={`shrink-0 min-w-[82px] rounded-xl px-3 py-2 text-left transition-all ${
                        isActive
                          ? "bg-purple-600 text-white shadow-lg shadow-purple-500/25"
                          : "bg-[#232326] text-[#F5F5F7] ring-1 ring-white/[0.06] hover:bg-[#2C2C2E]"
                      }`}
                    >
                      <div className="font-mono text-sm font-bold">{disp}</div>
                      <div className={`mt-0.5 font-mono text-[10px] ${isActive ? "text-purple-100" : "text-[#A1A1A6]"}`}>
                        {formatTime(c.start_time)}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Left: YouTube Video + Speed/Loop + Diagram + Editor */}
          <div className="no-print lg:col-span-6 space-y-4">
            <div className="overflow-hidden rounded-2xl bg-[#161618] ring-1 ring-white/[0.08] aspect-video flex items-center justify-center">
              {videoId ? (
                <div id={containerId} className="w-full h-full" />
              ) : (
                <div className="p-8 text-center text-xs text-[#A1A1A6]">
                  Paste a YouTube link above to stream and detect chords in real time.
                </div>
              )}
            </div>

            {videoId && (
              <div className="rounded-2xl bg-[#161618] p-3.5 ring-1 ring-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded-full bg-[#0A0A0C] p-1 ring-1 ring-white/[0.08]">
                  {[0.5, 0.75, 1.0, 1.25].map((r) => (
                    <button
                      key={r}
                      onClick={() => handleRate(r)}
                      className={`rounded-full px-2.5 py-1 font-mono text-xs ${
                        playbackRate === r ? "bg-purple-600 text-white font-semibold" : "text-[#A1A1A6]"
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setLoopStart(currentTime)}
                    className="rounded-full bg-[#232326] px-3 py-1 font-mono text-xs text-[#F5F5F7]"
                  >
                    A {loopStart !== null ? `(${formatTime(loopStart)})` : ""}
                  </button>
                  <button
                    onClick={() => {
                      setLoopEnd(currentTime);
                      setLoopActive(true);
                    }}
                    className="rounded-full bg-[#232326] px-3 py-1 font-mono text-xs text-[#F5F5F7]"
                  >
                    B {loopEnd !== null ? `(${formatTime(loopEnd)})` : ""}
                  </button>
                  <button
                    onClick={() => setLoopActive((v) => !v)}
                    disabled={loopStart === null || loopEnd === null}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs disabled:opacity-40 ${
                      loopActive ? "bg-purple-600 text-white" : "bg-[#232326] text-[#A1A1A6]"
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    Loop
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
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
              <ChordDiagram chordName={displayedNowChord === "—" ? "" : displayedNowChord} capo={capo} />
            </div>

            <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="flex-1 rounded-xl bg-[#0A0A0C] px-3 py-1.5 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
                />
                <button
                  onClick={handleSaveSession}
                  disabled={!videoId}
                  className="inline-flex items-center gap-1 rounded-full bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savedNotice ? "Saved" : "Save"}
                </button>
              </div>
              <textarea
                value={chordproText}
                onChange={(e) => setChordproText(e.target.value)}
                rows={10}
                spellCheck={false}
                className="w-full rounded-xl bg-[#0A0A0C] p-3 font-mono text-xs text-[#F5F5F7] leading-relaxed ring-1 ring-white/[0.08]"
              />
            </div>
          </div>

          {/* Right: Ultimate-Guitar Style Paper Sheet */}
          <div className="print-sheet lg:col-span-6 rounded-2xl bg-white p-6 sm:p-8 text-neutral-900 shadow-2xl text-[13px]">
            <div className="no-print mb-4 flex items-center justify-end gap-2">
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-200"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 rounded-full bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-700"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
            </div>

            <div className="border-b border-neutral-200 pb-3 mb-4">
              <h2 className="text-xl font-bold text-neutral-900">{title}</h2>
              <p className="mt-1 text-xs text-neutral-500">
                Key: <strong>{displayKey}</strong> {capo > 0 ? `· Capo ${capo}` : ""}
              </p>
            </div>

            <div className="space-y-2 overflow-x-auto">
              {previewBlocks.map((b, i) => {
                if (b.type === "spacer") return <div key={i} className="h-2.5" />;
                if (b.type === "section") {
                  return (
                    <div key={i} className="pt-2 font-mono font-semibold text-neutral-800">
                      [{b.label}]
                    </div>
                  );
                }
                return (
                  <div key={i} className="font-mono whitespace-pre leading-snug">
                    {b.chords && renderChordPillLine(b.chords)}
                    {b.lyrics && <div className="text-neutral-900">{b.lyrics}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
