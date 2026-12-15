import {
  parseChordProBlocks,
  renderAlignedPlainText,
  transposeChordProClient,
} from "./musicTheory";
import type {
  ChordSheet,
  PracticeLoop,
  Song,
  SongAnalysis,
  StemAsset,
} from "./types";

const DB_NAME = "sonoriff_offline_db";
const DB_VERSION = 1;

export interface LocalSongRecord {
  song: Song;
  audioBlob: Blob;
}

export interface LocalStemRecord {
  stem: StemAsset;
  audioBlob: Blob;
}

export interface YouTubeTimedChord {
  id: string;
  start_time: number;
  end_time: number;
  chord_name: string;
  confidence: number;
}

export interface YouTubeSessionRecord {
  videoId: string;
  title: string;
  chordpro: string;
  lyrics: string;
  chords?: YouTubeTimedChord[];
  updatedAt: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("songs")) db.createObjectStore("songs", { keyPath: "song.id" });
      if (!db.objectStoreNames.contains("analyses")) db.createObjectStore("analyses", { keyPath: "song_id" });
      if (!db.objectStoreNames.contains("stems")) db.createObjectStore("stems", { keyPath: "stem.id" });
      if (!db.objectStoreNames.contains("sheets")) db.createObjectStore("sheets", { keyPath: "song_id" });
      if (!db.objectStoreNames.contains("loops")) db.createObjectStore("loops", { keyPath: "id" });
      if (!db.objectStoreNames.contains("youtube_sessions")) db.createObjectStore("youtube_sessions", { keyPath: "videoId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut<T>(store: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(store: string, key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const localStore = {
  async saveSong(record: LocalSongRecord): Promise<void> {
    await idbPut("songs", record);
  },
  async listSongs(): Promise<Song[]> {
    const all = await idbGetAll<LocalSongRecord>("songs");
    return all
      .map((r) => r.song)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },
  async getSongRecord(songId: string): Promise<LocalSongRecord | undefined> {
    return idbGet<LocalSongRecord>("songs", songId);
  },
  async deleteSong(songId: string): Promise<void> {
    await idbDelete("songs", songId);
    await idbDelete("analyses", songId);
    await idbDelete("sheets", songId);
    const stems = await idbGetAll<LocalStemRecord>("stems");
    for (const s of stems) {
      if (s.stem.song_id === songId) await idbDelete("stems", s.stem.id);
    }
    const loops = await idbGetAll<PracticeLoop>("loops");
    for (const l of loops) {
      if (l.song_id === songId) await idbDelete("loops", l.id);
    }
  },
  async saveAnalysis(analysis: SongAnalysis): Promise<void> {
    await idbPut("analyses", analysis);
  },
  async getAnalysis(songId: string): Promise<SongAnalysis | undefined> {
    return idbGet<SongAnalysis>("analyses", songId);
  },
  async saveStems(songId: string, records: LocalStemRecord[]): Promise<void> {
    const existing = await idbGetAll<LocalStemRecord>("stems");
    for (const r of existing) {
      if (r.stem.song_id === songId) await idbDelete("stems", r.stem.id);
    }
    for (const r of records) {
      await idbPut("stems", r);
    }
  },
  async listStems(songId: string): Promise<StemAsset[]> {
    const all = await idbGetAll<LocalStemRecord>("stems");
    return all.filter((r) => r.stem.song_id === songId).map((r) => r.stem);
  },
  async getStemBlob(stemId: string): Promise<Blob | undefined> {
    const rec = await idbGet<LocalStemRecord>("stems", stemId);
    return rec?.audioBlob;
  },
  async saveSheet(sheet: ChordSheet): Promise<void> {
    await idbPut("sheets", sheet);
  },
  async getSheet(songId: string): Promise<ChordSheet | undefined> {
    return idbGet<ChordSheet>("sheets", songId);
  },
  async listLoops(songId: string): Promise<PracticeLoop[]> {
    const all = await idbGetAll<PracticeLoop>("loops");
    return all.filter((l) => l.song_id === songId);
  },
  async saveLoop(loop: PracticeLoop): Promise<void> {
    await idbPut("loops", loop);
  },
  async deleteLoop(loopId: string): Promise<void> {
    await idbDelete("loops", loopId);
  },
  async saveYouTubeSession(session: YouTubeSessionRecord): Promise<void> {
    await idbPut("youtube_sessions", session);
  },
  async getYouTubeSession(videoId: string): Promise<YouTubeSessionRecord | undefined> {
    return idbGet<YouTubeSessionRecord>("youtube_sessions", videoId);
  },
  async listYouTubeSessions(): Promise<YouTubeSessionRecord[]> {
    return idbGetAll<YouTubeSessionRecord>("youtube_sessions");
  },
  async deleteYouTubeSession(videoId: string): Promise<void> {
    await idbDelete("youtube_sessions", videoId);
  },
};

export function triggerTextDownload(content: string, filename: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function buildOfflineExportText(
  sheet: ChordSheet,
  format: "txt" | "chordpro",
  semitones: number,
  capo: number,
  showLyrics = true
): string {
  const transposed = transposeChordProClient(sheet.chordpro_content, semitones, capo);
  if (format === "chordpro") return transposed;
  const blocks = parseChordProBlocks(transposed, showLyrics);
  const header = `${sheet.title} — ${sheet.artist || "Unknown Artist"}\nKey: ${sheet.transposed_key} (Orig: ${sheet.original_key}) | Capo: ${capo} | BPM: ${Math.round(sheet.bpm)}\n${"=".repeat(48)}\n\n`;
  return header + renderAlignedPlainText(blocks) + "\n";
}
