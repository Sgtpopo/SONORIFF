"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, AudioLines, FileText, Layers } from "lucide-react";
import NavHeader from "@/components/NavHeader";
import AudioUploader from "@/components/AudioUploader";
import { getCapabilities } from "@/lib/api";
import type { SystemCapabilities } from "@/lib/types";

export default function HomePage() {
  const [caps, setCaps] = useState<SystemCapabilities | null>(null);

  useEffect(() => {
    getCapabilities().then(setCaps).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <NavHeader />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:px-6 lg:py-20">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
          {/* Left Hero */}
          <div className="lg:col-span-6 space-y-7">
            <div className="flex items-center gap-4">
              <img
                src="/sonoriff-logo.jpg"
                alt="SONORIFF Logo"
                className="h-14 w-14 rounded-2xl object-cover ring-1 ring-white/15 shadow-lg"
              />
              <div>
                <span className="text-xs font-semibold uppercase tracking-widest text-purple-400">
                  SONORIFF
                </span>
                <p className="text-xs text-[#A1A1A6]">AI Music Analysis &amp; Practice Studio</p>
              </div>
            </div>

            <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-[#F5F5F7] leading-[1.1]">
              Hear every chord. Isolate every instrument.
            </h1>

            <p className="text-base text-[#A1A1A6] leading-relaxed max-w-lg">
              Upload any song to extract beat-aligned chords, key, and BPM. Practice with pitch-locked
              slow motion, A/B loops, multitrack stem mixing, and clean ChordPro sheets.
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
              <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]">
                <AudioLines className="h-4 w-4 text-purple-400 mb-2" />
                <h3 className="text-xs font-semibold text-[#F5F5F7]">Beat-Aligned Chords</h3>
                <p className="mt-1 text-[11px] text-[#A1A1A6]">
                  Diatonic &amp; triad-focused recognition synced to musical beats.
                </p>
              </div>
              <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]">
                <Layers className="h-4 w-4 text-purple-400 mb-2" />
                <h3 className="text-xs font-semibold text-[#F5F5F7]">Stem Separation</h3>
                <p className="mt-1 text-[11px] text-[#A1A1A6]">
                  Mute, solo, and download vocals, drums, bass, and accompaniment.
                </p>
              </div>
              <div className="rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08]">
                <FileText className="h-4 w-4 text-purple-400 mb-2" />
                <h3 className="text-xs font-semibold text-[#F5F5F7]">Lyric Chord Sheets</h3>
                <p className="mt-1 text-[11px] text-[#A1A1A6]">
                  Paste lyrics, auto-place chords, transpose, and export PDF.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/library"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#161618] px-4 py-2 text-xs font-medium text-[#F5F5F7] ring-1 ring-white/[0.1] hover:bg-[#232326] transition-colors"
              >
                Open Library
                <ArrowRight className="h-3.5 w-3.5 text-purple-400" />
              </Link>
              {caps && (
                <span className="text-[11px] font-mono text-neutral-500">
                  {caps.chord_analyzer} · {caps.stem_providers.demucs ? "Demucs + Spectral" : "On-Device DSP"}
                </span>
              )}
            </div>
          </div>

          {/* Right Uploader */}
          <div className="lg:col-span-6">
            <AudioUploader />
          </div>
        </div>
      </main>
    </div>
  );
}
