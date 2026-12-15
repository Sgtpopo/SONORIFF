import { buildOfflineExportText, localStore, triggerTextDownload } from "./localStore";
import { analyzeAudioOffline, decodeAudioFile, separateStemsOffline } from "./offlineAudioEngine";
import type {
  ChordEvent,
  ChordSheet,
  CloudYouTubeSession,
  Job,
  PracticeLoop,
  Song,
  SongAnalysis,
  SongSection,
  StemAsset,
  SystemCapabilities,
  User,
} from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1";
const TOKEN_KEY = "sonoriff_token";

let _backendOnlineCache: boolean | null = null;
let _backendCheckedAt = 0;

export async function isBackendAvailable(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const now = Date.now();
  if (_backendOnlineCache !== null && now - _backendCheckedAt < 15000) {
    return _backendOnlineCache;
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    const res = await fetch(`${API_BASE}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    _backendOnlineCache = res.ok;
  } catch {
    _backendOnlineCache = false;
  }
  _backendCheckedAt = now;
  return _backendOnlineCache;
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function ensureAuthToken(): Promise<string> {
  const online = await isBackendAvailable();
  if (!online) return "offline-local-session";

  const existing = getStoredToken();
  if (existing) return existing;

  const res = await fetch(`${API_BASE}/auth/guest`, { method: "POST" });
  if (!res.ok) throw new Error("Could not initialize guest session with SONORIFF backend.");
  const data = await res.json();
  setStoredToken(data.access_token);
  return data.access_token;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await ensureAuthToken();
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 401) {
    setStoredToken(null);
    const newToken = await ensureAuthToken();
    headers.set("Authorization", `Bearer ${newToken}`);
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  }

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) msg = err.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export async function loginAccount(email: string, password: string): Promise<{ access_token: string; user: User }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const existing = getStoredToken();
  if (existing) headers["Authorization"] = `Bearer ${existing}`;

  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Login failed");
  }
  const data = await res.json();
  setStoredToken(data.access_token);
  return data;
}

export async function registerAccount(
  email: string,
  password: string,
  display_name: string
): Promise<{ access_token: string; user: User }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const existing = getStoredToken();
  if (existing) headers["Authorization"] = `Bearer ${existing}`;

  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password, display_name }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Registration failed");
  }
  const data = await res.json();
  setStoredToken(data.access_token);
  return data;
}

export async function loginWithGoogle(credential: string): Promise<{ access_token: string; user: User }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const existing = getStoredToken();
  if (existing) headers["Authorization"] = `Bearer ${existing}`;

  const res = await fetch(`${API_BASE}/auth/google`, {
    method: "POST",
    headers,
    body: JSON.stringify({ credential }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Google Sign-In failed");
  }
  const data = await res.json();
  setStoredToken(data.access_token);
  return data;
}

export async function getCurrentUser(): Promise<User> {
  const online = await isBackendAvailable();
  if (!online) {
    return {
      id: "offline-user",
      email: "offline@sonoriff.local",
      display_name: "On-Device Studio",
      is_guest: true,
      created_at: new Date().toISOString(),
    };
  }
  return apiFetch<User>("/auth/me");
}

export async function getCapabilities(): Promise<SystemCapabilities> {
  const online = await isBackendAvailable();
  if (!online) {
    return {
      chord_analyzer: "sonoriff-offline-hmm",
      beat_tracker: "web-audio-onset",
      ffmpeg_available: false,
      max_upload_mb: 150,
      max_duration_seconds: 900,
      stem_providers: { spectral: true, demucs: false, stemconsole: false },
      supported_formats: ["mp3", "wav", "flac", "m4a", "aac", "ogg"],
    };
  }
  const res = await fetch(`${API_BASE}/system/capabilities`);
  if (!res.ok) throw new Error("Failed to load capabilities");
  return res.json();
}

const offlineJobs = new Map<string, Job>();

export async function uploadSong(file: File, title?: string, artist?: string): Promise<Song> {
  if (await isBackendAvailable()) {
    const form = new FormData();
    form.append("file", file);
    if (title) form.append("title", title);
    if (artist) form.append("artist", artist);
    return apiFetch<Song>("/songs", { method: "POST", body: form });
  }

  const decoded = await decodeAudioFile(file);
  const now = new Date().toISOString();
  const ext = file.name.split(".").pop()?.toLowerCase() || "audio";
  const song: Song = {
    id: crypto.randomUUID(),
    user_id: "offline-user",
    title: (title || file.name.replace(/\.[^.]+$/, "")).trim(),
    artist: artist?.trim() || null,
    original_filename: file.name,
    duration: decoded.duration,
    sample_rate: decoded.sampleRate,
    channels: decoded.channels,
    file_format: ext,
    file_size_bytes: file.size,
    waveform_peaks: decoded.peaks,
    detected_key: null,
    bpm: null,
    analysis_status: "pending",
    separation_status: "pending",
    created_at: now,
    updated_at: now,
  };
  await localStore.saveSong({ song, audioBlob: file });
  return song;
}

export async function importYouTubeSong(url: string, title?: string, artist?: string): Promise<Song> {
  if (!(await isBackendAvailable())) {
    throw new Error(
      "Analyzing chords directly from a YouTube URL requires the SONORIFF backend running locally (start-sonoriff.bat). On-device offline mode supports uploading MP3/WAV/M4A files."
    );
  }
  return apiFetch<Song>("/songs/import-youtube", {
    method: "POST",
    body: JSON.stringify({ url, title: title || null, artist: artist || null }),
  });
}

export async function listSongs(): Promise<Song[]> {
  if (await isBackendAvailable()) return apiFetch<Song[]>("/songs");
  return localStore.listSongs();
}

export async function getSong(songId: string): Promise<Song> {
  if (await isBackendAvailable()) return apiFetch<Song>(`/songs/${songId}`);
  const rec = await localStore.getSongRecord(songId);
  if (!rec) throw new Error("Song not found in local storage.");
  return rec.song;
}

export async function updateSong(songId: string, data: { title?: string; artist?: string }): Promise<Song> {
  if (await isBackendAvailable()) {
    return apiFetch<Song>(`/songs/${songId}`, { method: "PATCH", body: JSON.stringify(data) });
  }
  const rec = await localStore.getSongRecord(songId);
  if (!rec) throw new Error("Song not found");
  if (data.title !== undefined) rec.song.title = data.title;
  if (data.artist !== undefined) rec.song.artist = data.artist || null;
  rec.song.updated_at = new Date().toISOString();
  await localStore.saveSong(rec);
  return rec.song;
}

export async function deleteSong(songId: string): Promise<void> {
  if (await isBackendAvailable()) return apiFetch<void>(`/songs/${songId}`, { method: "DELETE" });
  await localStore.deleteSong(songId);
}

export async function resolveSongAudioUrl(songId: string): Promise<string> {
  if (await isBackendAvailable()) {
    const token = getStoredToken() || "";
    return `${API_BASE}/songs/${songId}/audio?token=${encodeURIComponent(token)}`;
  }
  const rec = await localStore.getSongRecord(songId);
  if (!rec) return "";
  return URL.createObjectURL(rec.audioBlob);
}

export async function resolveStemAudioUrl(songId: string, stemId: string): Promise<string> {
  if (await isBackendAvailable()) {
    const token = getStoredToken() || "";
    return `${API_BASE}/songs/${songId}/stems/${stemId}/audio?token=${encodeURIComponent(token)}`;
  }
  const blob = await localStore.getStemBlob(stemId);
  return blob ? URL.createObjectURL(blob) : "";
}

export function getStemDownloadUrl(songId: string, stemId: string): string {
  const token = getStoredToken() || "";
  return `${API_BASE}/songs/${songId}/stems/${stemId}/audio?token=${encodeURIComponent(token)}&download=1`;
}

export async function startAnalysis(songId: string, stemId?: string): Promise<Job> {
  if (await isBackendAvailable()) {
    return apiFetch<Job>(`/songs/${songId}/analyze`, {
      method: "POST",
      body: JSON.stringify(stemId ? { stem_id: stemId } : {}),
    });
  }

  const jobId = crypto.randomUUID();
  const job: Job = {
    id: jobId,
    song_id: songId,
    job_type: "chord_analysis",
    model_name: "sonoriff-offline-hmm",
    model_version: "2.0.0",
    status: "processing",
    progress: 25,
    stage_message: "Decoding audio on-device...",
    error_message: null,
    created_at: new Date().toISOString(),
    completed_at: null,
  };
  offlineJobs.set(jobId, job);

  // Run async on next tick so UI sees progress cleanly
  setTimeout(async () => {
    try {
      const rec = await localStore.getSongRecord(songId);
      if (!rec) throw new Error("Song not found");
      const { buffer } = await decodeAudioFile(rec.audioBlob);
      offlineJobs.set(jobId, { ...job, progress: 65, stage_message: "Detecting chords, key & BPM..." });
      const { analysis } = analyzeAudioOffline(songId, buffer);
      await localStore.saveAnalysis(analysis);
      rec.song.detected_key = analysis.detected_key;
      rec.song.bpm = analysis.bpm;
      rec.song.analysis_status = "completed";
      await localStore.saveSong(rec);
      offlineJobs.set(jobId, {
        ...job,
        status: "completed",
        progress: 100,
        stage_message: "Analysis complete",
        completed_at: new Date().toISOString(),
      });
    } catch (err: unknown) {
      offlineJobs.set(jobId, {
        ...job,
        status: "failed",
        error_message: err instanceof Error ? err.message : "Offline analysis failed",
      });
    }
  }, 40);

  return job;
}

export async function getAnalysis(songId: string, stemId?: string): Promise<SongAnalysis> {
  if (await isBackendAvailable()) {
    const qs = stemId ? `?stem_id=${encodeURIComponent(stemId)}` : "";
    return apiFetch<SongAnalysis>(`/songs/${songId}/analysis${qs}`);
  }
  const analysis = await localStore.getAnalysis(songId);
  if (!analysis) throw new Error("Analysis has not been run yet.");
  return analysis;
}

export async function getJob(jobId: string): Promise<Job> {
  if (await isBackendAvailable()) return apiFetch<Job>(`/jobs/${jobId}`);
  const j = offlineJobs.get(jobId);
  if (!j) throw new Error("Job not found");
  return j;
}

export async function createChord(
  songId: string,
  payload: { start_time: number; end_time: number; chord_name: string }
): Promise<ChordEvent> {
  if (await isBackendAvailable()) {
    return apiFetch<ChordEvent>(`/songs/${songId}/chords`, { method: "POST", body: JSON.stringify(payload) });
  }
  const a = await localStore.getAnalysis(songId);
  if (!a) throw new Error("Analysis not found");
  const ev: ChordEvent = {
    id: crypto.randomUUID(),
    song_id: songId,
    source_stem_id: null,
    start_time: payload.start_time,
    end_time: payload.end_time,
    chord_name: payload.chord_name,
    confidence: 1.0,
    beat_position: null,
    bar_position: null,
    manually_edited: true,
    sort_order: a.chords.length,
  };
  a.chords.push(ev);
  a.chords.sort((x, y) => x.start_time - y.start_time);
  await localStore.saveAnalysis(a);
  return ev;
}

export async function updateChord(
  songId: string,
  chordId: string,
  payload: { chord_name?: string; start_time?: number; end_time?: number }
): Promise<ChordEvent> {
  if (await isBackendAvailable()) {
    return apiFetch<ChordEvent>(`/songs/${songId}/chords/${chordId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }
  const a = await localStore.getAnalysis(songId);
  if (!a) throw new Error("Analysis not found");
  const target = a.chords.find((c) => c.id === chordId);
  if (!target) throw new Error("Chord not found");
  if (payload.chord_name !== undefined) target.chord_name = payload.chord_name;
  if (payload.start_time !== undefined) target.start_time = payload.start_time;
  if (payload.end_time !== undefined) target.end_time = payload.end_time;
  target.manually_edited = true;
  target.confidence = 1.0;
  await localStore.saveAnalysis(a);
  return target;
}

export async function splitChord(
  songId: string,
  chordId: string,
  split_time: number,
  second_chord_name?: string
): Promise<ChordEvent[]> {
  if (await isBackendAvailable()) {
    return apiFetch<ChordEvent[]>(`/songs/${songId}/chords/${chordId}/split`, {
      method: "POST",
      body: JSON.stringify({ split_time, second_chord_name }),
    });
  }
  const a = await localStore.getAnalysis(songId);
  if (!a) throw new Error("Analysis not found");
  const idx = a.chords.findIndex((c) => c.id === chordId);
  if (idx === -1) throw new Error("Chord not found");
  const c = a.chords[idx];
  const origEnd = c.end_time;
  c.end_time = split_time;
  c.manually_edited = true;
  const second: ChordEvent = {
    ...c,
    id: crypto.randomUUID(),
    start_time: split_time,
    end_time: origEnd,
    chord_name: second_chord_name || c.chord_name,
    manually_edited: true,
  };
  a.chords.splice(idx + 1, 0, second);
  await localStore.saveAnalysis(a);
  return [c, second];
}

export async function mergeChord(songId: string, chordId: string, target_chord_id: string): Promise<ChordEvent> {
  if (await isBackendAvailable()) {
    return apiFetch<ChordEvent>(`/songs/${songId}/chords/${chordId}/merge`, {
      method: "POST",
      body: JSON.stringify({ target_chord_id }),
    });
  }
  const a = await localStore.getAnalysis(songId);
  if (!a) throw new Error("Analysis not found");
  const c1 = a.chords.find((c) => c.id === chordId);
  const c2 = a.chords.find((c) => c.id === target_chord_id);
  if (!c1 || !c2) throw new Error("Chord not found");
  c1.start_time = Math.min(c1.start_time, c2.start_time);
  c1.end_time = Math.max(c1.end_time, c2.end_time);
  c1.manually_edited = true;
  a.chords = a.chords.filter((c) => c.id !== target_chord_id);
  await localStore.saveAnalysis(a);
  return c1;
}

export async function deleteChord(songId: string, chordId: string): Promise<void> {
  if (await isBackendAvailable()) return apiFetch<void>(`/songs/${songId}/chords/${chordId}`, { method: "DELETE" });
  const a = await localStore.getAnalysis(songId);
  if (!a) return;
  a.chords = a.chords.filter((c) => c.id !== chordId);
  await localStore.saveAnalysis(a);
}

export async function updateSections(
  songId: string,
  sections: { section_name: string; start_time: number; end_time: number }[]
): Promise<SongSection[]> {
  return apiFetch<SongSection[]>(`/songs/${songId}/sections`, {
    method: "PUT",
    body: JSON.stringify({ sections }),
  });
}

export async function startSeparation(
  songId: string,
  mode: "4stem" | "6stem",
  provider: "auto" | "demucs" | "spectral" | "stemconsole" = "auto"
): Promise<Job> {
  if (await isBackendAvailable()) {
    return apiFetch<Job>(`/songs/${songId}/separate`, {
      method: "POST",
      body: JSON.stringify({ mode, provider }),
    });
  }

  const jobId = crypto.randomUUID();
  const job: Job = {
    id: jobId,
    song_id: songId,
    job_type: "stem_separation",
    model_name: "offline-web-audio-dsp",
    model_version: "1.0.0",
    status: "processing",
    progress: 25,
    stage_message: "Separating 4 stems on-device...",
    error_message: null,
    created_at: new Date().toISOString(),
    completed_at: null,
  };
  offlineJobs.set(jobId, job);

  setTimeout(async () => {
    try {
      const rec = await localStore.getSongRecord(songId);
      if (!rec) throw new Error("Song not found");
      const { buffer, duration, sampleRate } = await decodeAudioFile(rec.audioBlob);
      const outputs = await separateStemsOffline(buffer);
      const now = new Date().toISOString();
      const records = outputs.map((o) => ({
        stem: {
          id: crypto.randomUUID(),
          song_id: songId,
          instrument_name: o.instrument,
          model_name: "offline-web-audio-dsp",
          is_experimental: false,
          duration,
          sample_rate: sampleRate,
          waveform_peaks: o.peaks,
          processing_status: "ready",
          created_at: now,
        },
        audioBlob: o.blob,
      }));
      await localStore.saveStems(songId, records);
      rec.song.separation_status = "completed";
      await localStore.saveSong(rec);
      offlineJobs.set(jobId, {
        ...job,
        status: "completed",
        progress: 100,
        stage_message: "Separated 4 stems on-device",
        completed_at: new Date().toISOString(),
      });
    } catch (err: unknown) {
      offlineJobs.set(jobId, {
        ...job,
        status: "failed",
        error_message: err instanceof Error ? err.message : "Offline separation failed",
      });
    }
  }, 40);

  return job;
}

export async function listStems(songId: string): Promise<StemAsset[]> {
  if (await isBackendAvailable()) return apiFetch<StemAsset[]>(`/songs/${songId}/stems`);
  return localStore.listStems(songId);
}

async function generateOfflineSheet(songId: string): Promise<ChordSheet> {
  const rec = await localStore.getSongRecord(songId);
  const analysis = await localStore.getAnalysis(songId);
  const title = rec?.song.title || "Untitled";
  const artist = rec?.song.artist || "";
  const key = analysis?.detected_key || "C";
  const bpm = analysis?.bpm || 120;
  const chords = (analysis?.chords || []).filter((c) => c.chord_name !== "N").map((c) => c.chord_name);
  const lines: string[] = [
    `{title: ${title}}`,
    `{artist: ${artist || "Unknown Artist"}}`,
    `{key: ${key}}`,
    `{tempo: ${Math.round(bpm)}}`,
    "{capo: 0}",
    "",
    "{comment: Main}",
  ];
  for (let i = 0; i < chords.length; i += 4) {
    lines.push(chords.slice(i, i + 4).map((c) => `[${c}]`).join("  "));
  }
  const now = new Date().toISOString();
  const sheet: ChordSheet = {
    id: crypto.randomUUID(),
    song_id: songId,
    title,
    artist: artist || null,
    lyrics_content: "",
    chordpro_content: lines.join("\n") + "\n",
    original_key: key,
    transposed_key: key,
    capo: 0,
    bpm,
    created_at: now,
    updated_at: now,
  };
  await localStore.saveSheet(sheet);
  return sheet;
}

export async function getChordSheet(songId: string): Promise<ChordSheet> {
  if (await isBackendAvailable()) return apiFetch<ChordSheet>(`/songs/${songId}/sheet`);
  const existing = await localStore.getSheet(songId);
  if (existing) return existing;
  return generateOfflineSheet(songId);
}

export async function updateChordSheet(
  songId: string,
  payload: Partial<Pick<ChordSheet, "title" | "artist" | "lyrics_content" | "chordpro_content" | "transposed_key" | "capo">>
): Promise<ChordSheet> {
  if (await isBackendAvailable()) {
    return apiFetch<ChordSheet>(`/songs/${songId}/sheet`, { method: "PUT", body: JSON.stringify(payload) });
  }
  const sheet = await getChordSheet(songId);
  Object.assign(sheet, payload, { updated_at: new Date().toISOString() });
  await localStore.saveSheet(sheet);
  return sheet;
}

export async function regenerateChordSheet(songId: string): Promise<ChordSheet> {
  if (await isBackendAvailable()) return apiFetch<ChordSheet>(`/songs/${songId}/sheet/generate`, { method: "POST" });
  return generateOfflineSheet(songId);
}

export async function importChordProSheet(songId: string, chordpro_content: string): Promise<ChordSheet> {
  if (await isBackendAvailable()) {
    return apiFetch<ChordSheet>(`/songs/${songId}/sheet/import-chordpro`, {
      method: "POST",
      body: JSON.stringify({ chordpro_content }),
    });
  }
  const sheet = await getChordSheet(songId);
  sheet.chordpro_content = chordpro_content;
  sheet.updated_at = new Date().toISOString();
  await localStore.saveSheet(sheet);
  return sheet;
}

export async function downloadExport(
  songId: string,
  payload: {
    format: "pdf" | "txt" | "chordpro";
    semitones: number;
    capo: number;
    orientation?: "portrait" | "landscape";
    font_size?: number;
    show_diagrams?: boolean;
    show_lyrics?: boolean;
    compact?: boolean;
  },
  filename: string
): Promise<void> {
  if (!(await isBackendAvailable())) {
    if (payload.format === "pdf") {
      // Browser native print-to-PDF is cleanest offline without server ReportLab
      window.print();
      return;
    }
    const sheet = await getChordSheet(songId);
    const txt = buildOfflineExportText(sheet, payload.format, payload.semitones, payload.capo, payload.show_lyrics ?? true);
    triggerTextDownload(txt, filename);
    return;
  }

  const token = await ensureAuthToken();
  const res = await fetch(`${API_BASE}/songs/${songId}/exports`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Export failed");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function listLoops(songId: string): Promise<PracticeLoop[]> {
  if (await isBackendAvailable()) return apiFetch<PracticeLoop[]>(`/songs/${songId}/loops`);
  return localStore.listLoops(songId);
}

export async function createLoop(
  songId: string,
  payload: { loop_name: string; start_time: number; end_time: number }
): Promise<PracticeLoop> {
  if (await isBackendAvailable()) {
    return apiFetch<PracticeLoop>(`/songs/${songId}/loops`, { method: "POST", body: JSON.stringify(payload) });
  }
  const lp: PracticeLoop = {
    id: crypto.randomUUID(),
    song_id: songId,
    loop_name: payload.loop_name,
    start_time: payload.start_time,
    end_time: payload.end_time,
    created_at: new Date().toISOString(),
  };
  await localStore.saveLoop(lp);
  return lp;
}

export async function deleteLoop(songId: string, loopId: string): Promise<void> {
  if (await isBackendAvailable()) return apiFetch<void>(`/songs/${songId}/loops/${loopId}`, { method: "DELETE" });
  await localStore.deleteLoop(loopId);
}

export async function listYouTubeSessions(): Promise<CloudYouTubeSession[]> {
  if (await isBackendAvailable()) {
    return apiFetch<CloudYouTubeSession[]>("/youtube-sessions");
  }
  const rows = await localStore.listYouTubeSessions();
  return rows.map((r) => ({
    id: r.videoId,
    video_id: r.videoId,
    title: r.title,
    chordpro_content: r.chordpro,
    chords: r.chords || [],
    updated_at: r.updatedAt,
  }));
}

export async function getYouTubeSession(videoId: string): Promise<CloudYouTubeSession | null> {
  if (await isBackendAvailable()) {
    try {
      return await apiFetch<CloudYouTubeSession>(`/youtube-sessions/${videoId}`);
    } catch {
      return null;
    }
  }
  const rec = await localStore.getYouTubeSession(videoId);
  if (!rec) return null;
  return {
    id: rec.videoId,
    video_id: rec.videoId,
    title: rec.title,
    chordpro_content: rec.chordpro,
    chords: rec.chords || [],
    updated_at: rec.updatedAt,
  };
}

export async function saveYouTubeSession(
  videoId: string,
  payload: {
    title: string;
    chordpro_content: string;
    chords: CloudYouTubeSession["chords"];
  }
): Promise<CloudYouTubeSession> {
  if (await isBackendAvailable()) {
    return apiFetch<CloudYouTubeSession>(`/youtube-sessions/${videoId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }
  const updatedAt = new Date().toISOString();
  await localStore.saveYouTubeSession({
    videoId,
    title: payload.title,
    chordpro: payload.chordpro_content,
    lyrics: "",
    chords: payload.chords,
    updatedAt,
  });
  return {
    id: videoId,
    video_id: videoId,
    title: payload.title,
    chordpro_content: payload.chordpro_content,
    chords: payload.chords,
    updated_at: updatedAt,
  };
}

export async function deleteYouTubeSession(videoId: string): Promise<void> {
  if (await isBackendAvailable()) {
    return apiFetch<void>(`/youtube-sessions/${videoId}`, { method: "DELETE" });
  }
  await localStore.deleteYouTubeSession(videoId);
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
