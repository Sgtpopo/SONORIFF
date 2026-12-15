export const SHARP_NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const FLAT_NOTES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export const NOTE_TO_PC: Record<string, number> = {
  C: 0, "B#": 0,
  "C#": 1, Db: 1,
  D: 2,
  "D#": 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, "E#": 5,
  "F#": 6, Gb: 6,
  G: 7,
  "G#": 8, Ab: 8,
  A: 9,
  "A#": 10, Bb: 10,
  B: 11, Cb: 11,
};

const FLAT_KEYS = new Set(["F", "Bb", "Eb", "Ab", "Db", "Gb", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm"]);

export function transposeKey(keyName: string, semitones: number): string {
  if (!keyName) return "C";
  const isMinor = keyName.endsWith("m") && !keyName.endsWith("dim");
  const root = isMinor ? keyName.slice(0, -1) : keyName;
  const pc = NOTE_TO_PC[root];
  if (pc === undefined) return keyName;
  const newPc = ((pc + semitones) % 12 + 12) % 12;
  const sharp = SHARP_NOTES[newPc];
  const flat = FLAT_NOTES[newPc];
  const candidateFlat = isMinor ? `${flat}m` : flat;
  const chosen = FLAT_KEYS.has(candidateFlat) ? flat : sharp;
  return isMinor ? `${chosen}m` : chosen;
}

export function transposeChord(chordName: string, semitones: number, preferFlats = false): string {
  if (!chordName || chordName === "N" || chordName === "NC" || chordName === "X" || semitones % 12 === 0) {
    return chordName;
  }
  const m = chordName.trim().match(/^([A-G](?:#|b)?)(.*?)(?:\/([A-G](?:#|b)?))?$/);
  if (!m) return chordName;
  const [, root, quality, bass] = m;
  const pc = NOTE_TO_PC[root];
  if (pc === undefined) return chordName;
  const palette = preferFlats ? FLAT_NOTES : SHARP_NOTES;
  const newRoot = palette[((pc + semitones) % 12 + 12) % 12];
  if (bass && NOTE_TO_PC[bass] !== undefined) {
    const newBass = palette[((NOTE_TO_PC[bass] + semitones) % 12 + 12) % 12];
    return `${newRoot}${quality}/${newBass}`;
  }
  return `${newRoot}${quality}`;
}

export function getSemitoneDiff(fromKey: string, toKey: string): number {
  const cleanFrom = fromKey.replace(/m$/, "");
  const cleanTo = toKey.replace(/m$/, "");
  const p1 = NOTE_TO_PC[cleanFrom];
  const p2 = NOTE_TO_PC[cleanTo];
  if (p1 === undefined || p2 === undefined) return 0;
  return ((p2 - p1) % 12 + 12) % 12;
}

export function shouldPreferFlats(keyName: string): boolean {
  return FLAT_KEYS.has(keyName);
}

// Guitar chord voicings: frets [E2, A2, D3, G3, B3, E4], -1 = muted, 0 = open
export interface GuitarVoicing {
  frets: [number, number, number, number, number, number];
  fingers?: [number, number, number, number, number, number];
  baseFret?: number;
  label?: string;
}

const GUITAR_VOICINGS: Record<string, GuitarVoicing[]> = {
  C: [
    { frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], label: "Open" },
    { frets: [-1, 3, 5, 5, 5, 3], fingers: [0, 1, 3, 3, 3, 1], baseFret: 3, label: "A-shape Barre" },
  ],
  Cm: [{ frets: [-1, 3, 5, 5, 4, 3], fingers: [0, 1, 3, 4, 2, 1], baseFret: 3, label: "Barre" }],
  C7: [{ frets: [-1, 3, 2, 3, 1, 0], fingers: [0, 3, 2, 4, 1, 0], label: "Open" }],
  Cmaj7: [{ frets: [-1, 3, 2, 0, 0, 0], fingers: [0, 3, 2, 0, 0, 0], label: "Open" }],
  Cm7: [{ frets: [-1, 3, 5, 3, 4, 3], fingers: [0, 1, 3, 1, 2, 1], baseFret: 3, label: "Barre" }],
  "C#": [{ frets: [-1, 4, 6, 6, 6, 4], baseFret: 4, label: "Barre" }],
  "C#m": [{ frets: [-1, 4, 6, 6, 5, 4], baseFret: 4, label: "Barre" }],
  "C#m7": [{ frets: [-1, 4, 6, 4, 5, 4], baseFret: 4, label: "Barre" }],
  D: [
    { frets: [-1, -1, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2], label: "Open" },
    { frets: [-1, 5, 7, 7, 7, 5], baseFret: 5, label: "Barre" },
  ],
  Dm: [{ frets: [-1, -1, 0, 2, 3, 1], fingers: [0, 0, 0, 2, 3, 1], label: "Open" }],
  D7: [{ frets: [-1, -1, 0, 2, 1, 2], fingers: [0, 0, 0, 2, 1, 3], label: "Open" }],
  Dmaj7: [{ frets: [-1, -1, 0, 2, 2, 2], fingers: [0, 0, 0, 1, 1, 1], label: "Open" }],
  Dm7: [{ frets: [-1, -1, 0, 2, 1, 1], fingers: [0, 0, 0, 2, 1, 1], label: "Open" }],
  Dsus2: [{ frets: [-1, -1, 0, 2, 3, 0], fingers: [0, 0, 0, 1, 3, 0], label: "Open" }],
  Dsus4: [{ frets: [-1, -1, 0, 2, 3, 3], fingers: [0, 0, 0, 1, 2, 3], label: "Open" }],
  Eb: [{ frets: [-1, 6, 8, 8, 8, 6], baseFret: 6, label: "Barre" }],
  Ebm: [{ frets: [-1, 6, 8, 8, 7, 6], baseFret: 6, label: "Barre" }],
  E: [{ frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0], label: "Open" }],
  Em: [{ frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0], label: "Open" }],
  E7: [{ frets: [0, 2, 0, 1, 0, 0], fingers: [0, 2, 0, 1, 0, 0], label: "Open" }],
  Em7: [{ frets: [0, 2, 2, 0, 3, 0], fingers: [0, 2, 3, 0, 4, 0], label: "Open" }],
  Emaj7: [{ frets: [0, 2, 1, 1, 0, 0], fingers: [0, 3, 1, 2, 0, 0], label: "Open" }],
  F: [
    { frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], baseFret: 1, label: "E-shape Barre" },
    { frets: [-1, -1, 3, 2, 1, 1], fingers: [0, 0, 3, 2, 1, 1], label: "Easy F" },
  ],
  Fm: [{ frets: [1, 3, 3, 1, 1, 1], fingers: [1, 3, 4, 1, 1, 1], baseFret: 1, label: "Barre" }],
  F7: [{ frets: [1, 3, 1, 2, 1, 1], baseFret: 1, label: "Barre" }],
  Fmaj7: [{ frets: [-1, -1, 3, 2, 1, 0], fingers: [0, 0, 3, 2, 1, 0], label: "Open" }],
  "F#": [{ frets: [2, 4, 4, 3, 2, 2], baseFret: 2, label: "Barre" }],
  "F#m": [{ frets: [2, 4, 4, 2, 2, 2], baseFret: 2, label: "Barre" }],
  "F#m7": [{ frets: [2, 4, 2, 2, 2, 2], baseFret: 2, label: "Barre" }],
  G: [
    { frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 3], label: "Open" },
    { frets: [3, 5, 5, 4, 3, 3], baseFret: 3, label: "Barre" },
  ],
  Gm: [{ frets: [3, 5, 5, 3, 3, 3], baseFret: 3, label: "Barre" }],
  G7: [{ frets: [3, 2, 0, 0, 0, 1], fingers: [3, 2, 0, 0, 0, 1], label: "Open" }],
  Gmaj7: [{ frets: [3, 2, 0, 0, 0, 2], fingers: [2, 1, 0, 0, 0, 3], label: "Open" }],
  Gsus4: [{ frets: [3, 3, 0, 0, 1, 3], label: "Open" }],
  Ab: [{ frets: [4, 6, 6, 5, 4, 4], baseFret: 4, label: "Barre" }],
  "G#m": [{ frets: [4, 6, 6, 4, 4, 4], baseFret: 4, label: "Barre" }],
  A: [{ frets: [-1, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0], label: "Open" }],
  Am: [{ frets: [-1, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0], label: "Open" }],
  A7: [{ frets: [-1, 0, 2, 0, 2, 0], fingers: [0, 0, 1, 0, 2, 0], label: "Open" }],
  Am7: [{ frets: [-1, 0, 2, 0, 1, 0], fingers: [0, 0, 2, 0, 1, 0], label: "Open" }],
  Amaj7: [{ frets: [-1, 0, 2, 1, 2, 0], fingers: [0, 0, 2, 1, 3, 0], label: "Open" }],
  Asus2: [{ frets: [-1, 0, 2, 2, 0, 0], label: "Open" }],
  Asus4: [{ frets: [-1, 0, 2, 2, 3, 0], label: "Open" }],
  Bb: [{ frets: [-1, 1, 3, 3, 3, 1], baseFret: 1, label: "Barre" }],
  Bbm: [{ frets: [-1, 1, 3, 3, 2, 1], baseFret: 1, label: "Barre" }],
  B: [{ frets: [-1, 2, 4, 4, 4, 2], baseFret: 2, label: "Barre" }],
  Bm: [{ frets: [-1, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1], baseFret: 2, label: "Barre" }],
  B7: [{ frets: [-1, 2, 1, 2, 0, 2], fingers: [0, 2, 1, 3, 0, 4], label: "Open" }],
  Bm7: [{ frets: [-1, 2, 4, 2, 3, 2], baseFret: 2, label: "Barre" }],
};

// Normalize enharmonic root to lookup key in GUITAR_VOICINGS
const ENHARMONIC_TO_LOOKUP: Record<string, string> = {
  Db: "C#",
  "D#": "Eb",
  Gb: "F#",
  "G#": "Ab",
  "A#": "Bb",
};

export function getGuitarVoicings(chordName: string): GuitarVoicing[] {
  if (!chordName || chordName === "N" || chordName === "X") return [];
  const base = chordName.split("/")[0].trim();
  if (GUITAR_VOICINGS[base]) return GUITAR_VOICINGS[base];
  const m = base.match(/^([A-G](?:#|b)?)(.*)$/);
  if (!m) return [];
  const [, root, qual] = m;
  const altRoot = ENHARMONIC_TO_LOOKUP[root];
  if (altRoot && GUITAR_VOICINGS[`${altRoot}${qual}`]) {
    return GUITAR_VOICINGS[`${altRoot}${qual}`];
  }
  return [];
}

const QUALITY_INTERVALS: Record<string, number[]> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  mMaj7: [0, 3, 7, 11],
};

export function getChordPitchClasses(chordName: string): number[] {
  if (!chordName || chordName === "N" || chordName === "X") return [];
  const base = chordName.split("/")[0].trim();
  const m = base.match(/^([A-G](?:#|b)?)(.*)$/);
  if (!m) return [];
  const [, root, qual] = m;
  const rootPc = NOTE_TO_PC[root];
  const intervals = QUALITY_INTERVALS[qual];
  if (rootPc === undefined || !intervals) return [];
  return intervals.map((iv) => (rootPc + iv) % 12);
}

export interface AlignedBlock {
  type: "section" | "pair" | "spacer";
  label?: string;
  chords?: string;
  lyrics?: string;
}

export function transposeChordProClient(text: string, semitones: number, capo = 0): string {
  const keyMatch = text.match(/\{key:\s*([^}]+)\}/i);
  const origKey = keyMatch ? keyMatch[1].trim() : "C";
  const soundingKey = transposeKey(origKey, semitones);
  const shapeShift = semitones - capo;
  const preferFlats = shouldPreferFlats(soundingKey);

  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (/^\{key:/i.test(trimmed)) return `{key: ${soundingKey}}`;
      if (/^\{capo:/i.test(trimmed)) return `{capo: ${capo}}`;
      if (/^\{.*\}$/.test(trimmed)) return line;
      return line.replace(/\[([^\]]+)\]/g, (_, c) => `[${transposeChord(c, shapeShift, preferFlats)}]`);
    })
    .join("\n");
}

export function parseChordProBlocks(text: string, showLyrics = true): AlignedBlock[] {
  const blocks: AlignedBlock[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      blocks.push({ type: "spacer" });
      continue;
    }
    const dir = trimmed.match(/^\{([a-zA-Z_]+)(?::\s*(.*?))?\}$/);
    if (dir) {
      const k = dir[1].toLowerCase();
      const v = (dir[2] || "").trim();
      if ((k === "comment" || k === "c") && v) blocks.push({ type: "section", label: v });
      else if (k === "start_of_chorus" || k === "soc") blocks.push({ type: "section", label: v || "Chorus" });
      else if ((k === "start_of_verse" || k === "sov") && v) blocks.push({ type: "section", label: v });
      else if (k === "start_of_bridge" || k === "sob") blocks.push({ type: "section", label: v || "Bridge" });
      continue;
    }

    const chordChars: string[] = [];
    const lyricChars: string[] = [];
    let idx = 0;
    let lyricCol = 0;
    let nextChordCol = 0;

    while (idx < rawLine.length) {
      if (rawLine[idx] === "[") {
        const end = rawLine.indexOf("]", idx + 1);
        if (end !== -1) {
          const chord = rawLine.slice(idx + 1, end);
          const targetCol = Math.max(lyricCol, nextChordCol);
          while (chordChars.length < targetCol) chordChars.push(" ");
          chordChars.push(...chord.split(""));
          nextChordCol = chordChars.length + 2;
          idx = end + 1;
          continue;
        }
      }
      lyricChars.push(rawLine[idx]);
      lyricCol += 1;
      idx += 1;
    }

    blocks.push({
      type: "pair",
      chords: chordChars.join("").trimEnd(),
      lyrics: showLyrics ? lyricChars.join("").trimEnd() : "",
    });
  }
  return blocks;
}

export function renderAlignedPlainText(blocks: AlignedBlock[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.type === "spacer") out.push("");
    else if (b.type === "section") out.push(`[${b.label}]`);
    else {
      if (b.chords) out.push(b.chords);
      if (b.lyrics) out.push(b.lyrics);
    }
  }
  return out.join("\n");
}
