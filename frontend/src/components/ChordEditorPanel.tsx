"use client";

import React, { useEffect, useState } from "react";
import { GitMerge, Plus, Scissors, Trash2 } from "lucide-react";
import type { ChordEvent } from "@/lib/types";
import { createChord, deleteChord, mergeChord, splitChord, updateChord } from "@/lib/api";

interface ChordEditorPanelProps {
  songId: string;
  selectedChord: ChordEvent | null;
  nextChord: ChordEvent | null;
  currentTime: number;
  duration: number;
  onUpdated: () => Promise<void>;
}

export default function ChordEditorPanel({
  songId,
  selectedChord,
  nextChord,
  currentTime,
  duration,
  onUpdated,
}: ChordEditorPanelProps) {
  const [chordName, setChordName] = useState("");
  const [startTime, setStartTime] = useState("0");
  const [endTime, setEndTime] = useState("0");
  const [newChordName, setNewChordName] = useState("C");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedChord) {
      setChordName(selectedChord.chord_name);
      setStartTime(selectedChord.start_time.toFixed(2));
      setEndTime(selectedChord.end_time.toFixed(2));
      setError(null);
    }
  }, [selectedChord]);

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChord) return;
    setBusy(true);
    setError(null);
    try {
      await updateChord(songId, selectedChord.id, {
        chord_name: chordName.trim(),
        start_time: Number(startTime),
        end_time: Number(endTime),
      });
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update chord");
    } finally {
      setBusy(false);
    }
  }

  async function handleSplit() {
    if (!selectedChord) return;
    const mid =
      currentTime > selectedChord.start_time + 0.1 && currentTime < selectedChord.end_time - 0.1
        ? currentTime
        : (selectedChord.start_time + selectedChord.end_time) / 2;
    setBusy(true);
    setError(null);
    try {
      await splitChord(songId, selectedChord.id, mid);
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Split failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleMerge() {
    if (!selectedChord || !nextChord) return;
    setBusy(true);
    setError(null);
    try {
      await mergeChord(songId, selectedChord.id, nextChord.id);
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Merge failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!selectedChord) return;
    setBusy(true);
    setError(null);
    try {
      await deleteChord(songId, selectedChord.id);
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddManual() {
    setBusy(true);
    setError(null);
    const st = Math.max(0, Math.min(duration - 0.5, currentTime));
    const et = Math.min(duration, st + 2.0);
    try {
      await createChord(songId, {
        start_time: Number(st.toFixed(2)),
        end_time: Number(et.toFixed(2)),
        chord_name: newChordName.trim() || "C",
      });
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Add chord failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1A6]">
          Edit Selected Chord
        </span>
        {selectedChord?.manually_edited && (
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-400">
            Edited
          </span>
        )}
      </div>

      {selectedChord ? (
        <form onSubmit={handleSaveEdit} className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-[10px] text-[#A1A1A6]">Chord</label>
              <input
                type="text"
                value={chordName}
                onChange={(e) => setChordName(e.target.value)}
                className="w-full rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 font-mono text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#A1A1A6]">Start (s)</label>
              <input
                type="number"
                step="0.05"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 font-mono text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#A1A1A6]">End (s)</label>
              <input
                type="number"
                step="0.05"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 font-mono text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="submit"
              disabled={busy}
              className="rounded-full bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSplit}
              className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] hover:bg-[#2C2C2E]"
            >
              <Scissors className="h-3 w-3" />
              Split
            </button>
            <button
              type="button"
              disabled={busy || !nextChord}
              onClick={handleMerge}
              className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] hover:bg-[#2C2C2E] disabled:opacity-40"
            >
              <GitMerge className="h-3 w-3" />
              Merge
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleDelete}
              className="ml-auto inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/25"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </form>
      ) : (
        <p className="text-xs text-[#A1A1A6]">Select any chord in the timeline or progression to edit.</p>
      )}

      <div className="border-t border-white/[0.08] pt-3 flex items-center gap-2">
        <input
          type="text"
          value={newChordName}
          onChange={(e) => setNewChordName(e.target.value)}
          placeholder="Chord"
          className="w-20 rounded-xl bg-[#0A0A0C] px-2.5 py-1.5 font-mono text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
        />
        <button
          type="button"
          disabled={busy}
          onClick={handleAddManual}
          className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08] hover:bg-[#2C2C2E]"
        >
          <Plus className="h-3 w-3" />
          Add at {currentTime.toFixed(1)}s
        </button>
      </div>

      {error && <p className="text-xs text-rose-400">{error}</p>}
    </div>
  );
}
