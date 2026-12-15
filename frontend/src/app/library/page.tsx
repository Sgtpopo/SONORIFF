"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Edit3, FileText, Layers, Loader2, Music, Plus, Trash2 } from "lucide-react";
import NavHeader from "@/components/NavHeader";
import { deleteSong, formatTime, listSongs, updateSong } from "@/lib/api";
import type { Song } from "@/lib/types";

export default function LibraryPage() {
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const data = await listSongs();
      setSongs(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load songs");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleRename(songId: string) {
    if (!editTitle.trim()) return;
    await updateSong(songId, { title: editTitle.trim() });
    setEditingId(null);
    await load();
  }

  async function handleDelete(songId: string, title: string) {
    if (!confirm(`Delete "${title}" and all its stems and transcriptions?`)) return;
    await deleteSong(songId);
    await load();
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <NavHeader />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F7]">Library</h1>
            <p className="mt-0.5 text-xs text-[#A1A1A6]">
              Your analyzed songs, separated stems, and chord sheets.
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Upload Track
          </Link>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-300 ring-1 ring-rose-500/30">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-24 text-sm text-[#A1A1A6]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-purple-400" />
            Loading library...
          </div>
        ) : songs.length === 0 ? (
          <div className="rounded-2xl bg-[#161618] p-14 text-center ring-1 ring-white/[0.08]">
            <Music className="mx-auto mb-3 h-8 w-8 text-neutral-500" />
            <p className="text-sm font-medium text-[#F5F5F7]">No songs yet</p>
            <p className="mt-1 text-xs text-[#A1A1A6]">Upload an MP3, WAV, FLAC, M4A, AAC, or OGG file to start.</p>
            <Link
              href="/"
              className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-5 py-2 text-xs font-semibold text-white hover:bg-purple-500"
            >
              Upload First Song
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Mobile Card List */}
            <div className="space-y-3 md:hidden">
              {songs.map((s) => (
                <div key={s.id} className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/studio?id=${s.id}`}
                        className="block truncate text-sm font-semibold text-[#F5F5F7] hover:text-purple-400"
                      >
                        {s.title}
                      </Link>
                      <p className="mt-0.5 truncate text-xs text-[#A1A1A6]">
                        {s.artist || s.original_filename} · {formatTime(s.duration)}
                        {s.detected_key ? ` · ${s.detected_key}` : ""}
                        {s.bpm ? ` · ${Math.round(s.bpm)} BPM` : ""}
                      </p>
                    </div>
                    <button
                      onClick={() => handleDelete(s.id, s.title)}
                      title="Delete song"
                      className="rounded-full p-1.5 text-[#A1A1A6] hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/studio?id=${s.id}`}
                      className="flex-1 text-center rounded-full bg-purple-600 py-2 text-xs font-semibold text-white"
                    >
                      Chords
                    </Link>
                    <Link
                      href={`/stems?id=${s.id}`}
                      className="flex-1 text-center rounded-full bg-[#232326] py-2 text-xs font-medium text-[#F5F5F7]"
                    >
                      Stems
                    </Link>
                    <Link
                      href={`/sheet?id=${s.id}`}
                      className="flex-1 text-center rounded-full bg-[#232326] py-2 text-xs font-medium text-[#F5F5F7]"
                    >
                      Sheet
                    </Link>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-2xl bg-[#161618] ring-1 ring-white/[0.08]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/[0.08] text-[11px] font-medium uppercase tracking-wider text-[#A1A1A6]">
                <tr>
                  <th className="px-5 py-3.5">Track</th>
                  <th className="px-4 py-3.5">Duration</th>
                  <th className="px-4 py-3.5">Key &amp; BPM</th>
                  <th className="px-4 py-3.5">Analysis</th>
                  <th className="px-4 py-3.5">Stems</th>
                  <th className="px-5 py-3.5 text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {songs.map((s) => (
                  <tr key={s.id} className="hover:bg-white/[0.03] transition-colors">
                    <td className="px-5 py-3.5">
                      {editingId === s.id ? (
                        <div className="flex items-center gap-2">
                          <input
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="rounded-lg bg-[#0A0A0C] px-2.5 py-1 text-xs text-white ring-1 ring-purple-500 focus:outline-none"
                          />
                          <button
                            onClick={() => handleRename(s.id)}
                            className="text-xs font-semibold text-purple-400 hover:underline"
                          >
                            Save
                          </button>
                        </div>
                      ) : (
                        <div>
                          <Link
                            href={`/studio?id=${s.id}`}
                            className="font-medium text-[#F5F5F7] hover:text-purple-400 transition-colors"
                          >
                            {s.title}
                          </Link>
                          <div className="text-xs text-[#A1A1A6]">
                            {s.artist || s.original_filename} · {s.file_format.toUpperCase()}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#A1A1A6] tabular-nums">
                      {formatTime(s.duration)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#F5F5F7] tabular-nums">
                      {s.detected_key ? (
                        <>
                          <span className="text-purple-400 font-semibold">{s.detected_key}</span>
                          {s.bpm ? <span className="text-[#A1A1A6]"> · {Math.round(s.bpm)} BPM</span> : ""}
                        </>
                      ) : (
                        <span className="text-neutral-600">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          s.analysis_status === "completed"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : s.analysis_status === "failed"
                            ? "bg-rose-500/15 text-rose-400"
                            : "bg-purple-500/15 text-purple-300"
                        }`}
                      >
                        {s.analysis_status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          s.separation_status === "completed"
                            ? "bg-purple-500/15 text-purple-300"
                            : "bg-white/[0.06] text-[#A1A1A6]"
                        }`}
                      >
                        {s.separation_status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          href={`/studio?id=${s.id}`}
                          className="rounded-full bg-[#232326] px-3 py-1 text-xs font-medium text-[#F5F5F7] hover:bg-purple-600 transition-colors"
                        >
                          Chords
                        </Link>
                        <Link
                          href={`/stems?id=${s.id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1 text-xs font-medium text-[#F5F5F7] hover:bg-purple-600 transition-colors"
                        >
                          <Layers className="h-3 w-3" />
                          Stems
                        </Link>
                        <Link
                          href={`/sheet?id=${s.id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1 text-xs font-medium text-[#F5F5F7] hover:bg-purple-600 transition-colors"
                        >
                          <FileText className="h-3 w-3" />
                          Sheet
                        </Link>
                        <button
                          onClick={() => {
                            setEditingId(s.id);
                            setEditTitle(s.title);
                          }}
                          title="Rename"
                          className="rounded-full p-1.5 text-[#A1A1A6] hover:text-white"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(s.id, s.title)}
                          title="Delete song"
                          className="rounded-full p-1.5 text-[#A1A1A6] hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
