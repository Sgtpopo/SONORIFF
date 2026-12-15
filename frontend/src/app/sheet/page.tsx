"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Check,
  Copy,
  Download,
  FileUp,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  Save,
  Wand2,
} from "lucide-react";
import NavHeader from "@/components/NavHeader";
import TransposeControls from "@/components/TransposeControls";
import ChordDiagram from "@/components/ChordDiagram";
import {
  downloadExport,
  getAnalysis,
  getChordSheet,
  getSong,
  importChordProSheet,
  regenerateChordSheet,
  updateChordSheet,
} from "@/lib/api";
import {
  parseChordProBlocks,
  renderAlignedPlainText,
  transposeChordProClient,
  transposeKey,
} from "@/lib/musicTheory";
import type { ChordSheet, Song, SongAnalysis } from "@/lib/types";

export default function ChordSheetEditorPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#000000]" />}>
      <ChordSheetEditorInner />
    </Suspense>
  );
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

function mapLyricsToChordPro(
  plainLyrics: string,
  detectedChords: string[],
  meta: { title: string; artist: string; key: string; bpm: number; capo: number }
): string {
  const palette = detectedChords.length > 0 ? detectedChords : ["C", "G", "Am", "F"];
  const lines = plainLyrics.split(/\r?\n/);
  const out: string[] = [
    `{title: ${meta.title}}`,
    `{artist: ${meta.artist || "Unknown Artist"}}`,
    `{key: ${meta.key || "C"}}`,
    `{tempo: ${Math.round(meta.bpm || 120)}}`,
    `{capo: ${meta.capo || 0}}`,
    "",
  ];

  let chordIdx = 0;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      out.push("");
      continue;
    }
    const secMatch =
      trimmed.match(/^\[([^\]]+)\]$/) ||
      trimmed.match(/^(Intro|Verse.*|Pre-Chorus.*|Chorus.*|Bridge.*|Outro.*):?$/i);
    if (secMatch) {
      out.push(`{comment: ${secMatch[1].trim()}}`);
      continue;
    }

    const words = raw.split(/(\s+)/);
    const nonSpaceCount = words.filter((w) => w.trim().length > 0).length;
    const c1 = palette[chordIdx % palette.length];
    chordIdx++;

    if (nonSpaceCount >= 5) {
      const midWordIdx = Math.floor(words.length * 0.55);
      const c2 = palette[chordIdx % palette.length];
      chordIdx++;
      out.push(`[${c1}]${words.slice(0, midWordIdx).join("")}[${c2}]${words.slice(midWordIdx).join("")}`);
    } else {
      out.push(`[${c1}]${raw}`);
    }
  }

  return out.join("\n").trim() + "\n";
}

function ChordSheetEditorInner() {
  const params = useSearchParams();
  const songId = params.get("id") || "";

  const [song, setSong] = useState<Song | null>(null);
  const [analysis, setAnalysis] = useState<SongAnalysis | null>(null);
  const [sheet, setSheet] = useState<ChordSheet | null>(null);

  const [editorMode, setEditorMode] = useState<"lyrics" | "chordpro">("lyrics");
  const [plainLyrics, setPlainLyrics] = useState("");
  const [chordproText, setChordproText] = useState("");
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [semitones, setSemitones] = useState(0);
  const [capo, setCapo] = useState(0);

  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [fontSize, setFontSize] = useState(13);
  const [showDiagrams, setShowDiagrams] = useState(false);
  const [showLyrics, setShowLyrics] = useState(true);
  const [compact, setCompact] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!songId) {
      setLoading(false);
      setError("No song ID specified.");
      return;
    }
    try {
      const [s, sh] = await Promise.all([getSong(songId), getChordSheet(songId)]);
      setSong(s);
      setSheet(sh);
      setChordproText(sh.chordpro_content);
      setPlainLyrics(sh.lyrics_content || "");
      setTitle(sh.title);
      setArtist(sh.artist || "");
      setCapo(sh.capo || 0);
      try {
        const a = await getAnalysis(songId);
        setAnalysis(a);
      } catch {
        setAnalysis(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load chord sheet");
    } finally {
      setLoading(false);
    }
  }, [songId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const origKey = sheet?.original_key || analysis?.detected_key || "C";
  const displayKey = transposeKey(origKey, semitones);

  const transposedPro = useMemo(
    () => transposeChordProClient(chordproText, semitones, capo),
    [chordproText, semitones, capo]
  );

  const previewBlocks = useMemo(
    () => parseChordProBlocks(transposedPro, showLyrics),
    [transposedPro, showLyrics]
  );

  const uniqueChords = useMemo(() => {
    const found = new Set<string>();
    const matches = transposedPro.matchAll(/\[([^\]]+)\]/g);
    for (const m of matches) {
      if (m[1] && m[1] !== "N") found.add(m[1]);
    }
    return Array.from(found).slice(0, 12);
  }, [transposedPro]);

  const detectedSequence = useMemo(
    () => (analysis?.chords || []).map((c) => c.chord_name).filter((c) => c !== "N"),
    [analysis]
  );

  const detectedPalette = useMemo(() => Array.from(new Set(detectedSequence)), [detectedSequence]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateChordSheet(songId, {
        title,
        artist,
        lyrics_content: plainLyrics,
        chordpro_content: chordproText,
        transposed_key: displayKey,
        capo,
      });
      setSheet(updated);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function handleAutoPlaceLyrics() {
    if (!plainLyrics.trim()) return;
    const mapped = mapLyricsToChordPro(plainLyrics, detectedSequence, {
      title,
      artist,
      key: origKey,
      bpm: sheet?.bpm || 120,
      capo,
    });
    setChordproText(mapped);
    setEditorMode("chordpro");
  }

  async function handleRegenerate() {
    if (!confirm("Reset chart to detected chords? Unsaved edits will be replaced.")) return;
    const sh = await regenerateChordSheet(songId);
    setSheet(sh);
    setChordproText(sh.chordpro_content);
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    const text = await f.text();
    const sh = await importChordProSheet(songId, text);
    setSheet(sh);
    setChordproText(sh.chordpro_content);
    setTitle(sh.title);
    setArtist(sh.artist || "");
    setCapo(sh.capo);
    setEditorMode("chordpro");
  }

  async function handleCopy() {
    const header = `${title} — ${artist || "Unknown Artist"}\nKey: ${displayKey} (Orig: ${origKey}) | Capo: ${capo} | BPM: ${Math.round(
      sheet?.bpm || 120
    )}\n\n`;
    const body = renderAlignedPlainText(previewBlocks);
    await navigator.clipboard.writeText(header + body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function insertToken(token: string) {
    setChordproText((prev) => (prev.endsWith("\n") || prev.length === 0 ? prev + token : prev + " " + token));
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-[#000000]">
        <NavHeader />
        <div className="flex flex-1 items-center justify-center text-sm text-[#A1A1A6]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-purple-400" />
          Loading Chord Sheet...
        </div>
      </div>
    );
  }

  if (!song || !sheet) {
    return (
      <div className="min-h-screen flex flex-col bg-[#000000]">
        <NavHeader />
        <div className="p-10 text-center text-rose-400">{error || "Chord sheet unavailable."}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#000000]">
      <NavHeader />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-5">
        <div className="no-print flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#F5F5F7]">{title} — Sheet</h1>
            <p className="mt-0.5 text-xs text-[#A1A1A6]">
              Paste lyrics to auto-place detected chords, edit inline ChordPro, transpose, and export PDF.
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
              className="inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-xs font-medium text-[#A1A1A6] hover:text-white"
            >
              <Layers className="h-3 w-3" />
              Stems
            </Link>
            <Link
              href={`/sheet?id=${song.id}`}
              className="rounded-full bg-[#2C2C2E] px-3.5 py-1 text-xs font-medium text-white shadow-sm"
            >
              Sheet
            </Link>
          </div>
        </div>

        <div className="no-print grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5">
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

          <div className="lg:col-span-7 rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save"}
              </button>
              <button
                onClick={handleRegenerate}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reset Chords
              </button>
              <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]">
                <FileUp className="h-3.5 w-3.5" />
                Import .pro
                <input type="file" accept=".pro,.cho,.chopro,.txt" className="hidden" onChange={handleImportFile} />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                onClick={() =>
                  downloadExport(song.id, { format: "txt", semitones, capo, show_lyrics: showLyrics }, `${title}.txt`)
                }
                className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
              >
                <Download className="h-3.5 w-3.5" />
                TXT
              </button>
              <button
                onClick={() =>
                  downloadExport(song.id, { format: "chordpro", semitones, capo }, `${title}.pro`)
                }
                className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
              >
                <Download className="h-3.5 w-3.5" />
                .pro
              </button>
              <button
                onClick={() =>
                  downloadExport(
                    song.id,
                    { format: "pdf", semitones, capo, orientation, font_size: fontSize, show_diagrams: showDiagrams, show_lyrics: showLyrics, compact },
                    `${title}.pdf`
                  )
                }
                className="inline-flex items-center gap-1 rounded-full bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
              >
                <Download className="h-3.5 w-3.5" />
                PDF
              </button>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 rounded-full bg-[#232326] px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-[#2C2C2E]"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
            </div>
          </div>
        </div>

        <div className="no-print rounded-2xl bg-[#161618] px-4 py-2.5 ring-1 ring-white/[0.08] flex flex-wrap items-center gap-5 text-xs text-[#A1A1A6]">
          <span className="text-[11px] font-semibold uppercase tracking-wider">Sheet Options:</span>
          <select
            value={orientation}
            onChange={(e) => setOrientation(e.target.value as "portrait" | "landscape")}
            className="rounded-xl bg-[#0A0A0C] px-2.5 py-1 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
          >
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
          <label className="flex items-center gap-1.5">
            <span>Size</span>
            <input
              type="number"
              min={10}
              max={18}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-14 rounded-xl bg-[#0A0A0C] px-2 py-0.5 font-mono text-[#F5F5F7] ring-1 ring-white/[0.08]"
            />
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer text-[#F5F5F7]">
            <input type="checkbox" checked={showDiagrams} onChange={(e) => setShowDiagrams(e.target.checked)} className="accent-purple-500" />
            Chord Diagrams
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer text-[#F5F5F7]">
            <input type="checkbox" checked={showLyrics} onChange={(e) => setShowLyrics(e.target.checked)} className="accent-purple-500" />
            Lyrics
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer text-[#F5F5F7]">
            <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} className="accent-purple-500" />
            Compact
          </label>
        </div>

        {error && (
          <div className="no-print rounded-xl bg-rose-500/10 p-3 text-xs text-rose-300 ring-1 ring-rose-500/30">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          <div className="no-print lg:col-span-5 rounded-2xl bg-[#161618] p-4 ring-1 ring-white/[0.08] space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Song Title"
                className="rounded-xl bg-[#0A0A0C] px-3 py-2 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
              />
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Artist"
                className="rounded-xl bg-[#0A0A0C] px-3 py-2 text-xs text-[#F5F5F7] ring-1 ring-white/[0.08]"
              />
            </div>

            <div className="flex rounded-full bg-[#0A0A0C] p-1 ring-1 ring-white/[0.08]">
              <button
                type="button"
                onClick={() => setEditorMode("lyrics")}
                className={`flex-1 rounded-full py-1.5 text-xs font-medium transition-colors ${
                  editorMode === "lyrics" ? "bg-[#2C2C2E] text-white shadow-sm" : "text-[#A1A1A6]"
                }`}
              >
                Paste Lyrics (Easy)
              </button>
              <button
                type="button"
                onClick={() => setEditorMode("chordpro")}
                className={`flex-1 rounded-full py-1.5 text-xs font-medium transition-colors ${
                  editorMode === "chordpro" ? "bg-[#2C2C2E] text-white shadow-sm" : "text-[#A1A1A6]"
                }`}
              >
                ChordPro Source
              </button>
            </div>

            {editorMode === "lyrics" ? (
              <div className="space-y-3">
                <p className="text-[11px] text-[#A1A1A6]">
                  Paste your lyrics below (include optional <code className="text-purple-300">[Chorus 1]</code> or{" "}
                  <code className="text-purple-300">[Verse 1]</code> headings), then auto-place detected chords.
                </p>
                <textarea
                  value={plainLyrics}
                  onChange={(e) => setPlainLyrics(e.target.value)}
                  rows={16}
                  placeholder={"[Verse 1]\nIn the darkness, we were waiting\nWithout hope, without light\n\n[Chorus 1]\nOh come let us adore Him"}
                  className="w-full rounded-xl bg-[#0A0A0C] p-3.5 font-mono text-xs text-[#F5F5F7] leading-relaxed ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAutoPlaceLyrics}
                  disabled={!plainLyrics.trim()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-purple-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 transition-colors"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Auto-Place Detected Chords onto Lyrics
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1">
                  {["Intro", "Verse 1", "Pre-Chorus", "Chorus 1", "Bridge", "Outro"].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => insertToken(`\n{comment: ${sec}}\n`)}
                      className="rounded-full bg-[#232326] px-2.5 py-1 text-[10px] text-[#F5F5F7] hover:bg-[#2C2C2E]"
                    >
                      + {sec}
                    </button>
                  ))}
                </div>
                {detectedPalette.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {detectedPalette.map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => insertToken(`[${ch}]`)}
                        className="rounded-full bg-purple-500/15 px-2.5 py-0.5 font-mono text-[10px] text-purple-300 ring-1 ring-purple-500/30 hover:bg-purple-500/25"
                      >
                        [{ch}]
                      </button>
                    ))}
                  </div>
                )}
                <textarea
                  value={chordproText}
                  onChange={(e) => setChordproText(e.target.value)}
                  rows={18}
                  spellCheck={false}
                  className="w-full rounded-xl bg-[#0A0A0C] p-3.5 font-mono text-xs text-[#F5F5F7] leading-relaxed ring-1 ring-white/[0.08] focus:ring-purple-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div
            className={`print-sheet lg:col-span-7 rounded-2xl bg-white text-neutral-900 shadow-2xl ${
              compact ? "p-6" : "p-8 sm:p-10"
            }`}
            style={{ fontSize: `${fontSize}px` }}
          >
            <div className="border-b border-neutral-200 pb-3.5 mb-5">
              <h2 className="text-2xl font-bold tracking-tight text-neutral-900">{title}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2.5 text-xs text-neutral-500">
                <span className="font-medium text-neutral-700">{artist || "Unknown Artist"}</span>
                <span>·</span>
                <span>
                  Key: <strong className="text-neutral-900">{displayKey}</strong> (Orig: {origKey})
                </span>
                {capo > 0 && (
                  <>
                    <span>·</span>
                    <span>Capo {capo}</span>
                  </>
                )}
                <span>·</span>
                <span>{Math.round(sheet.bpm || 120)} BPM</span>
              </div>
            </div>

            {showDiagrams && uniqueChords.length > 0 && (
              <div className="mb-6 grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                {uniqueChords.map((ch) => (
                  <ChordDiagram key={ch} chordName={ch} capo={capo} compact lightPaper />
                ))}
              </div>
            )}

            <div className={`overflow-x-auto ${compact ? "space-y-1.5" : "space-y-2.5"}`}>
              {previewBlocks.map((b, i) => {
                if (b.type === "spacer") return <div key={i} className={compact ? "h-2" : "h-3"} />;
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
