"use client";

import React from "react";
import { RotateCcw } from "lucide-react";
import { SHARP_NOTES, getSemitoneDiff, transposeKey } from "@/lib/musicTheory";

interface TransposeControlsProps {
  originalKey: string;
  semitones: number;
  capo: number;
  onSemitonesChange: (val: number) => void;
  onCapoChange: (val: number) => void;
  onReset: () => void;
}

export default function TransposeControls({
  originalKey,
  semitones,
  capo,
  onSemitonesChange,
  onCapoChange,
  onReset,
}: TransposeControlsProps) {
  const currentKey = transposeKey(originalKey || "C", semitones);
  const isMinor = originalKey.endsWith("m") && !originalKey.endsWith("dim");
  const keyOptions = SHARP_NOTES.map((n) => (isMinor ? `${n}m` : n));

  return (
    <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1A6]">
          Key &amp; Capo
        </span>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 text-[11px] text-[#A1A1A6] hover:text-purple-400 transition-colors"
        >
          <RotateCcw className="h-3 w-3" />
          Reset ({originalKey})
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSemitonesChange(semitones - 1)}
          className="rounded-full bg-[#232326] px-3 py-1.5 text-xs font-mono font-semibold text-[#F5F5F7] ring-1 ring-white/[0.08] hover:bg-[#2C2C2E]"
        >
          -1
        </button>
        <div className="min-w-[64px] text-center">
          <div className="font-mono text-sm font-bold text-purple-400">{currentKey}</div>
          <div className="text-[10px] text-[#A1A1A6]">
            {semitones === 0 ? "Original" : `${semitones > 0 ? "+" : ""}${semitones} st`}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onSemitonesChange(semitones + 1)}
          className="rounded-full bg-[#232326] px-3 py-1.5 text-xs font-mono font-semibold text-[#F5F5F7] ring-1 ring-white/[0.08] hover:bg-[#2C2C2E]"
        >
          +1
        </button>

        <select
          value={currentKey}
          onChange={(e) => {
            const diff = getSemitoneDiff(originalKey || "C", e.target.value);
            onSemitonesChange(diff);
          }}
          className="ml-auto rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 text-xs font-mono text-[#F5F5F7] ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
          aria-label="Target Key"
        >
          {keyOptions.map((k) => (
            <option key={k} value={k}>
              Key: {k}
            </option>
          ))}
        </select>

        <select
          value={capo}
          onChange={(e) => onCapoChange(Number(e.target.value))}
          className="rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 text-xs font-mono text-[#F5F5F7] ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
          aria-label="Capo Fret"
        >
          {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
            <option key={c} value={c}>
              {c === 0 ? "No Capo" : `Capo ${c}`}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
