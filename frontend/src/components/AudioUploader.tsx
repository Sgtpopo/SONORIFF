"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileAudio, Loader2, Upload } from "lucide-react";
import { startAnalysis, uploadSong } from "@/lib/api";

export default function AudioUploader({ onUploaded }: { onUploaded?: (songId: string) => void }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState<string | null>(null);

  function selectFile(f: File) {
    setFile(f);
    setError(null);
    if (!title) {
      const base = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      setTitle(base);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;

    setError(null);
    setBusy(true);
    try {
      setStatusText("Uploading & decoding audio...");
      const song = await uploadSong(file, title || undefined, artist || undefined);
      setStatusText("Analyzing chords & beats...");
      await startAnalysis(song.id);
      if (onUploaded) {
        onUploaded(song.id);
      } else {
        router.push(`/studio?id=${song.id}`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to process track");
      setBusy(false);
      setStatusText("");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl bg-[#161618] p-6 ring-1 ring-white/[0.08] shadow-xl">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.[0]) selectFile(e.dataTransfer.files[0]);
        }}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer rounded-xl border border-dashed p-8 text-center transition-all ${
          dragging
            ? "border-purple-400 bg-purple-500/10"
            : "border-white/[0.14] bg-[#0A0A0C]/60 hover:border-purple-400/60"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".mp3,.wav,.flac,.m4a,.aac,.ogg,audio/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.[0]) selectFile(e.target.files[0]);
          }}
        />
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#232326] text-purple-400">
          {file ? <FileAudio className="h-5 w-5" /> : <Upload className="h-5 w-5" />}
        </div>
        {file ? (
          <div>
            <p className="text-sm font-medium text-[#F5F5F7]">{file.name}</p>
            <p className="mt-1 text-xs text-[#A1A1A6]">
              {(file.size / (1024 * 1024)).toFixed(2)} MB · Tap to choose a different file
            </p>
          </div>
        ) : (
          <div>
            <p className="text-sm font-medium text-[#F5F5F7]">
              Drop an audio track here, or <span className="text-purple-400">browse</span>
            </p>
            <p className="mt-1.5 text-xs text-[#A1A1A6]">
              MP3, WAV, FLAC, M4A, AAC, OGG · Up to 100 MB
            </p>
          </div>
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#A1A1A6]">Song Title</label>
          <input
            type="text"
            placeholder="e.g. O Come Let Us Adore Him"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-xl bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-neutral-600 ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#A1A1A6]">Artist</label>
          <input
            type="text"
            placeholder="Optional"
            value={artist}
            onChange={(e) => setArtist(e.target.value)}
            className="w-full rounded-xl bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-neutral-600 ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300 ring-1 ring-rose-500/30">
          {error}
        </div>
      )}

      <div className="mt-5 flex items-center justify-between gap-3">
        <span className="text-xs text-[#A1A1A6]">{statusText}</span>
        <button
          type="submit"
          disabled={!file || busy}
          className="inline-flex items-center gap-2 rounded-full bg-purple-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? "Processing..." : "Analyze Track"}
        </button>
      </div>
    </form>
  );
}
