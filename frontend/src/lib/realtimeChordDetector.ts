import { FLAT_NOTES, NOTE_TO_PC, SHARP_NOTES, shouldPreferFlats } from "./musicTheory";

export interface RealtimeChordTick {
  chord: string;
  confidence: number;
  chroma: number[];
  detectedKey: string;
}

interface ChordTemplate {
  root: number;
  suffix: string;
  pcs: number[];
  vec: number[];
  prior: number;
}

const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const MAJOR_SCALE = new Set([0, 2, 4, 5, 7, 9, 11]);
const MINOR_SCALE = new Set([0, 2, 3, 5, 7, 8, 10]);

// Relative to key root: `${relPc}:${suffix}`
const PRIMARY_MAJOR_TRIADS = new Set(["0:", "2:m", "4:m", "5:", "7:", "9:m"]);
const PRIMARY_MINOR_TRIADS = new Set(["0:m", "3:", "5:m", "7:m", "7:", "8:", "10:"]);

const TEMPLATES: ChordTemplate[] = (() => {
  const qualities: { suffix: string; intervals: number[]; weights: number[]; prior: number }[] = [
    { suffix: "", intervals: [0, 4, 7], weights: [1.0, 0.85, 0.78], prior: 0.08 },
    { suffix: "m", intervals: [0, 3, 7], weights: [1.0, 0.88, 0.78], prior: 0.08 },
    { suffix: "7", intervals: [0, 4, 7, 10], weights: [1.0, 0.8, 0.68, 0.74], prior: 0.0 },
    { suffix: "maj7", intervals: [0, 4, 7, 11], weights: [1.0, 0.8, 0.68, 0.76], prior: 0.0 },
    { suffix: "m7", intervals: [0, 3, 7, 10], weights: [1.0, 0.82, 0.68, 0.74], prior: 0.0 },
    { suffix: "sus4", intervals: [0, 5, 7], weights: [1.0, 0.82, 0.8], prior: -0.015 },
  ];

  const list: ChordTemplate[] = [];
  for (let pc = 0; pc < 12; pc++) {
    for (const q of qualities) {
      const vec = new Array<number>(12).fill(0);
      const pcs: number[] = [];
      q.intervals.forEach((iv, i) => {
        const pitch = (pc + iv) % 12;
        vec[pitch] = q.weights[i];
        pcs.push(pitch);
      });
      const norm = Math.hypot(...vec) || 1;
      list.push({
        root: pc,
        suffix: q.suffix,
        pcs,
        vec: vec.map((v) => v / norm),
        prior: q.prior,
      });
    }
  }
  return list;
})();

function pearsonCorr(a: ArrayLike<number>, b: number[], rotateOffset: number): number {
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < 12; i++) {
    sumA += a[(i + rotateOffset) % 12];
    sumB += b[i];
  }
  const meanA = sumA / 12;
  const meanB = sumB / 12;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[(i + rotateOffset) % 12] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-9 ? num / den : 0;
}

function parseKeyInfo(keyName: string): { rootPc: number; isMinor: boolean } {
  const trimmed = (keyName || "C").trim();
  const isMinor = trimmed.endsWith("m") && !trimmed.endsWith("dim");
  const rootStr = isMinor ? trimmed.slice(0, -1) : trimmed;
  const rootPc = NOTE_TO_PC[rootStr] ?? 0;
  return { rootPc, isMinor };
}

export class RealtimeChordDetector {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private emaChroma = new Float32Array(12);
  private candidateChord = "N";
  private candidateCount = 0;
  private stableChord = "N";
  private lockedKey: string | null = null;
  private detectedKey = "C";
  private songChroma = new Float32Array(12);
  private songFrames = 0;

  setKeyLock(keyName: string | null): void {
    this.lockedKey = keyName;
    this.candidateChord = "N";
    this.candidateCount = 0;
  }

  async startTabAudio(onTick: (tick: RealtimeChordTick) => void, onEnded?: () => void): Promise<void> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Tab audio capture is not supported on this browser. Use Mic Listen instead.");
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } as MediaTrackConstraints,
    });
    stream.getVideoTracks().forEach((t) => t.stop());
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error("No audio track was shared. Check 'Share tab audio' when prompted.");
    }
    audioTracks[0].addEventListener("ended", () => {
      this.stop();
      onEnded?.();
    });
    this.startWithStream(stream, onTick);
  }

  async startMicrophone(onTick: (tick: RealtimeChordTick) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is not available in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.startWithStream(stream, onTick);
  }

  private estimateKey(): string {
    let bestKey = "C";
    let bestCorr = -Infinity;
    for (let root = 0; root < 12; root++) {
      const majCorr = pearsonCorr(this.songChroma, KS_MAJOR, root);
      if (majCorr > bestCorr) {
        bestCorr = majCorr;
        const flatName = FLAT_NOTES[root];
        bestKey = shouldPreferFlats(flatName) ? flatName : SHARP_NOTES[root];
      }
      const minCorr = pearsonCorr(this.songChroma, KS_MINOR, root);
      if (minCorr > bestCorr) {
        bestCorr = minCorr;
        const flatMinor = `${FLAT_NOTES[root]}m`;
        bestKey = shouldPreferFlats(flatMinor) ? flatMinor : `${SHARP_NOTES[root]}m`;
      }
    }
    return bestKey;
  }

  private startWithStream(stream: MediaStream, onTick: (tick: RealtimeChordTick) => void): void {
    this.stop();
    this.stream = stream;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 16384;
    analyser.smoothingTimeConstant = 0.65;
    source.connect(analyser);
    this.analyser = analyser;

    const freqDb = new Float32Array(analyser.frequencyBinCount);
    const sr = ctx.sampleRate;
    const binHz = sr / analyser.fftSize;

    const minFreq = 440 * Math.pow(2, (40 - 0.84 - 69) / 12);
    const maxFreq = 440 * Math.pow(2, (84 + 0.84 - 69) / 12);
    const minScanBin = Math.max(1, Math.floor(minFreq / binHz));
    const maxScanBin = Math.min(freqDb.length - 1, Math.ceil(maxFreq / binHz));

    this.emaChroma.fill(0);
    this.songChroma.fill(0);
    this.songFrames = 0;
    this.detectedKey = "C";
    this.candidateChord = "N";
    this.candidateCount = 0;
    this.stableChord = "N";

    this.timer = setInterval(() => {
      if (!this.analyser) return;
      this.analyser.getFloatFrequencyData(freqDb);

      let peakDb = -Infinity;
      for (let b = minScanBin; b <= maxScanBin; b++) {
        if (freqDb[b] > peakDb) peakDb = freqDb[b];
      }

      if (!Number.isFinite(peakDb) || peakDb < -76) {
        onTick({
          chord: "N",
          confidence: 0.8,
          chroma: Array.from(this.emaChroma),
          detectedKey: this.detectedKey,
        });
        return;
      }

      const floorDb = Math.max(peakDb - 42, -82);
      const fullChroma = new Float32Array(12);
      const bassChroma = new Float32Array(12);
      let totalEnergy = 0;

      // Accumulate Gaussian-windowed linear energy from MIDI 40 (E2) to MIDI 84 (C6)
      for (let midi = 40; midi <= 84; midi++) {
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        const fLow = 440 * Math.pow(2, (midi - 0.84 - 69) / 12);
        const fHigh = 440 * Math.pow(2, (midi + 0.84 - 69) / 12);
        const bLow = Math.max(1, Math.floor(fLow / binHz));
        const bHigh = Math.min(freqDb.length - 1, Math.ceil(fHigh / binHz));

        const octaveWeight = midi >= 48 && midi <= 76 ? 1.0 : 0.7;
        let noteEnergy = 0;
        for (let b = bLow; b <= bHigh; b++) {
          const db = freqDb[b];
          if (db < floorDb) continue;
          const semiDist = 12 * Math.log2((b * binHz) / freq);
          const gauss = Math.exp(-0.5 * (semiDist / 0.28) * (semiDist / 0.28));
          noteEnergy += Math.pow(10, (db - peakDb) / 10) * gauss;
        }

        const weighted = noteEnergy * octaveWeight;
        fullChroma[midi % 12] += weighted;
        if (midi <= 59) {
          bassChroma[midi % 12] += noteEnergy;
        }
        totalEnergy += weighted;
      }

      if (totalEnergy < 1e-5) {
        onTick({
          chord: "N",
          confidence: 0.8,
          chroma: Array.from(this.emaChroma),
          detectedKey: this.detectedKey,
        });
        return;
      }

      const normFull = Math.hypot(...fullChroma) || 1;
      const normBass = Math.hypot(...bassChroma) || 1;
      for (let i = 0; i < 12; i++) {
        const normed = fullChroma[i] / normFull;
        this.emaChroma[i] = 0.68 * this.emaChroma[i] + 0.32 * normed;
        this.songChroma[i] += normed;
      }
      this.songFrames++;

      if (this.songFrames >= 12) {
        this.detectedKey = this.estimateKey();
      }

      const normEma = Math.hypot(...this.emaChroma) || 1;
      const chromaVec = Array.from(this.emaChroma, (v) => v / normEma);

      const activeKey = this.lockedKey || this.detectedKey;
      const useScalePrior = this.lockedKey !== null || this.songFrames >= 12;
      const { rootPc: keyRoot, isMinor } = parseKeyInfo(activeKey);
      const scaleSet = isMinor ? MINOR_SCALE : MAJOR_SCALE;
      const primarySet = isMinor ? PRIMARY_MINOR_TRIADS : PRIMARY_MAJOR_TRIADS;
      const preferFlats = shouldPreferFlats(activeKey);
      const notePalette = preferFlats ? FLAT_NOTES : SHARP_NOTES;

      let bestLabel = "N";
      let bestScore = -Infinity;
      let secondScore = -Infinity;

      for (const tpl of TEMPLATES) {
        let dot = 0;
        for (let i = 0; i < 12; i++) dot += tpl.vec[i] * chromaVec[i];

        const bassBoost = 0.09 * (bassChroma[tpl.root] / normBass);
        let scalePrior = 0;
        if (useScalePrior) {
          const relRoot = (tpl.root - keyRoot + 12) % 12;
          const isPrimary = primarySet.has(`${relRoot}:${tpl.suffix}`);
          const allInScale = tpl.pcs.every((pc) => scaleSet.has((pc - keyRoot + 12) % 12));
          if (isPrimary) {
            scalePrior = this.lockedKey ? 0.24 : 0.15;
          } else if (allInScale) {
            scalePrior = this.lockedKey ? 0.12 : 0.07;
          } else {
            scalePrior = this.lockedKey ? -0.28 : -0.12;
          }
        }

        const label = `${notePalette[tpl.root]}${tpl.suffix}`;
        const hysteresis = label === this.stableChord ? 0.045 : 0;
        const score = dot + tpl.prior + bassBoost + scalePrior + hysteresis;

        if (score > bestScore) {
          secondScore = bestScore;
          bestScore = score;
          bestLabel = label;
        } else if (score > secondScore) {
          secondScore = score;
        }
      }

      // Require 4 consecutive ticks (~400ms) before switching chord
      if (bestLabel === this.candidateChord) {
        this.candidateCount++;
      } else {
        this.candidateChord = bestLabel;
        this.candidateCount = 1;
      }

      if (this.candidateCount >= 4) {
        this.stableChord = bestLabel;
      }

      const margin = Math.max(0, bestScore - secondScore);
      const confidence = Math.min(0.98, Math.max(0.4, 0.42 + 0.4 * Math.max(0, bestScore - 0.55) + 0.25 * margin));

      onTick({
        chord: this.stableChord,
        confidence: Number(confidence.toFixed(2)),
        chroma: chromaVec,
        detectedKey: this.detectedKey,
      });
    }, 100);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
    this.songChroma.fill(0);
    this.songFrames = 0;
  }
}
