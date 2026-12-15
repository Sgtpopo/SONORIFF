"use client";

import React, { useEffect, useRef } from "react";
import type { ChordEvent } from "@/lib/types";
import { shouldPreferFlats, transposeChord, transposeKey } from "@/lib/musicTheory";

interface WaveformTimelineProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  chords: ChordEvent[];
  beats: number[];
  downbeats: number[];
  loopStart: number | null;
  loopEnd: number | null;
  loopActive: boolean;
  semitones: number;
  capo: number;
  originalKey: string;
  selectedChordId: string | null;
  onSeek: (time: number) => void;
  onSelectChord: (chord: ChordEvent) => void;
}

export default function WaveformTimeline({
  peaks,
  duration,
  currentTime,
  chords,
  beats,
  downbeats,
  loopStart,
  loopEnd,
  loopActive,
  semitones,
  capo,
  originalKey,
  selectedChordId,
  onSeek,
  onSelectChord,
}: WaveformTimelineProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const activePillRef = useRef<HTMLButtonElement>(null);
  const preferFlats = shouldPreferFlats(transposeKey(originalKey || "C", semitones));
  const shapeShift = semitones - capo;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || duration <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = "#0A0A0C";
    ctx.fillRect(0, 0, width, height);

    // A/B Loop Highlight
    if (loopStart !== null && loopEnd !== null && loopEnd > loopStart) {
      const lx = (loopStart / duration) * width;
      const lw = ((loopEnd - loopStart) / duration) * width;
      ctx.fillStyle = loopActive ? "rgba(168, 85, 247, 0.16)" : "rgba(168, 85, 247, 0.06)";
      ctx.fillRect(lx, 0, lw, height);
      ctx.strokeStyle = "#A855F7";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, height);
      ctx.moveTo(lx + lw, 0);
      ctx.lineTo(lx + lw, height);
      ctx.stroke();
    }

    // Subtle Beat & Downbeat Grid
    const downbeatSet = new Set(downbeats.map((d) => d.toFixed(2)));
    for (const b of beats) {
      const bx = (b / duration) * width;
      const isDownbeat = downbeatSet.has(b.toFixed(2));
      ctx.strokeStyle = isDownbeat ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.04)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx, height);
      ctx.stroke();
    }

    // Waveform Bars
    const midY = height * 0.5;
    const maxBarH = height * 0.42;
    const n = peaks.length || 1;
    const barW = Math.max(1.5, width / n);
    const playX = (currentTime / duration) * width;

    for (let i = 0; i < n; i++) {
      const x = (i / n) * width;
      const amp = Math.max(0.06, peaks[i] || 0);
      const h = amp * maxBarH;
      ctx.fillStyle = x <= playX ? "#A855F7" : "#3A3A3C";
      ctx.fillRect(x, midY - h, Math.max(1, barW - 0.8), h * 2);
    }

    // Playhead
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, height);
    ctx.stroke();
  }, [peaks, duration, currentTime, beats, downbeats, loopStart, loopEnd, loopActive]);

  // Auto-center active chord in the scrollable rail
  const activeChordId = chords.find((c) => currentTime >= c.start_time && currentTime < c.end_time)?.id;
  useEffect(() => {
    if (activePillRef.current && railRef.current) {
      activePillRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
    }
  }, [activeChordId]);

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  }

  return (
    <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-3">
      {/* Waveform Canvas */}
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        className="h-24 w-full cursor-pointer rounded-xl ring-1 ring-white/[0.06]"
      />

      {/* Zoomed, Readable Auto-Scrolling Chord Rail (No Barcode Squishing!) */}
      <div
        ref={railRef}
        className="flex items-center gap-2 overflow-x-auto pb-1.5 pt-0.5 scroll-smooth"
      >
        {chords.length === 0 ? (
          <div className="w-full py-2 text-center text-xs text-[#A1A1A6]">
            Chord timeline will appear here after analysis.
          </div>
        ) : (
          chords.map((c) => {
            const isActive = c.id === activeChordId;
            const isSelected = c.id === selectedChordId;
            const disp = transposeChord(c.chord_name, shapeShift, preferFlats);
            const mins = Math.floor(c.start_time / 60);
            const secs = Math.floor(c.start_time % 60)
              .toString()
              .padStart(2, "0");

            return (
              <button
                key={c.id}
                ref={isActive ? activePillRef : undefined}
                type="button"
                onClick={() => {
                  onSeek(c.start_time);
                  onSelectChord(c);
                }}
                className={`shrink-0 min-w-[86px] rounded-xl px-3 py-2 text-left transition-all ${
                  isActive
                    ? "bg-purple-600 text-white shadow-lg shadow-purple-500/25 ring-1 ring-purple-300/60"
                    : isSelected
                    ? "bg-[#2C2C2E] text-white ring-1 ring-purple-400/60"
                    : "bg-[#232326] text-[#F5F5F7] ring-1 ring-white/[0.06] hover:bg-[#2C2C2E]"
                }`}
              >
                <div className="font-mono text-sm font-bold leading-tight">{disp}</div>
                <div
                  className={`mt-0.5 font-mono text-[10px] ${
                    isActive ? "text-purple-100" : "text-[#A1A1A6]"
                  }`}
                >
                  {mins}:{secs}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
