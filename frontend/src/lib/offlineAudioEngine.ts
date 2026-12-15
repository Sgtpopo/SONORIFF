import { encodeWavBlob } from "./audioEngine";
import { NOTE_TO_PC, SHARP_NOTES } from "./musicTheory";
import type { ChordEvent, SongAnalysis, SongSection } from "./types";

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const CHORD_QUALITIES: { suffix: string; intervals: number[]; weights: number[]; isTriad: boolean }[] = [
  { suffix: "", intervals: [0, 4, 7], weights: [1.0, 0.85, 0.78], isTriad: true },
  { suffix: "m", intervals: [0, 3, 7], weights: [1.0, 0.88, 0.78], isTriad: true },
  { suffix: "7", intervals: [0, 4, 7, 10], weights: [1.0, 0.80, 0.68, 0.75], isTriad: false },
  { suffix: "maj7", intervals: [0, 4, 7, 11], weights: [1.0, 0.80, 0.68, 0.78], isTriad: false },
  { suffix: "m7", intervals: [0, 3, 7, 10], weights: [1.0, 0.82, 0.68, 0.75], isTriad: false },
  { suffix: "dim", intervals: [0, 3, 6], weights: [1.0, 0.85, 0.85], isTriad: false },
  { suffix: "sus2", intervals: [0, 2, 7], weights: [1.0, 0.82, 0.80], isTriad: false },
  { suffix: "sus4", intervals: [0, 5, 7], weights: [1.0, 0.82, 0.80], isTriad: false },
];

function pearsonCorr(a: number[], b: number[]): number {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-9 ? num / den : 0;
}

function rotate(arr: number[], shift: number): number[] {
  const n = arr.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    out[(i + shift) % n] = arr[i];
  }
  return out;
}

function estimateKey(chromaMean: number[]): { key: string; confidence: number } {
  let bestKey = "C";
  let bestCorr = -1;
  let secondCorr = -1;
  for (let pc = 0; pc < 12; pc++) {
    const cMaj = pearsonCorr(chromaMean, rotate(MAJOR_PROFILE, pc));
    const cMin = pearsonCorr(chromaMean, rotate(MINOR_PROFILE, pc));
    for (const [name, c] of [
      [SHARP_NOTES[pc], cMaj],
      [`${SHARP_NOTES[pc]}m`, cMin],
    ] as [string, number][]) {
      if (c > bestCorr) {
        secondCorr = bestCorr;
        bestCorr = c;
        bestKey = name;
      } else if (c > secondCorr) {
        secondCorr = c;
      }
    }
  }
  const conf = Math.max(0, Math.min(1, 0.5 * (bestCorr + 1) * 0.7 + Math.max(0, bestCorr - secondCorr) * 1.5));
  return { key: bestKey, confidence: Number(conf.toFixed(3)) };
}

function diatonicChords(keyName: string): Set<string> {
  const isMinor = keyName.endsWith("m");
  const root = isMinor ? keyName.slice(0, -1) : keyName;
  const pc = NOTE_TO_PC[root] ?? 0;
  const specs: [number, string][] = isMinor
    ? [[0, "m"], [2, "dim"], [3, ""], [5, "m"], [7, "m"], [7, ""], [7, "7"], [8, ""], [10, ""]]
    : [[0, ""], [2, "m"], [4, "m"], [5, ""], [7, ""], [7, "7"], [9, "m"], [11, "dim"]];
  return new Set(specs.map(([iv, q]) => `${SHARP_NOTES[(pc + iv) % 12]}${q}`));
}

export function computePeaksFromBuffer(buf: AudioBuffer, numBins = 600): number[] {
  const ch0 = buf.getChannelData(0);
  const total = ch0.length;
  if (total === 0) return new Array(numBins).fill(0);
  const peaks = new Float32Array(numBins);
  const step = Math.max(1, Math.floor(total / numBins));
  let maxVal = 0;
  for (let i = 0; i < numBins; i++) {
    const start = Math.floor((i / numBins) * total);
    const end = Math.min(total, start + step);
    let pk = 0;
    const stride = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += stride) {
      const v = Math.abs(ch0[j]);
      if (v > pk) pk = v;
    }
    peaks[i] = pk;
    if (pk > maxVal) maxVal = pk;
  }
  const scale = maxVal > 1e-6 ? 1 / maxVal : 1;
  return Array.from(peaks, (v) => Number((v * scale).toFixed(4)));
}

export async function decodeAudioFile(file: Blob): Promise<{
  buffer: AudioBuffer;
  duration: number;
  sampleRate: number;
  channels: number;
  peaks: number[];
}> {
  const arr = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const buffer = await ctx.decodeAudioData(arr);
    const peaks = computePeaksFromBuffer(buffer, 600);
    return {
      buffer,
      duration: Number(buffer.duration.toFixed(3)),
      sampleRate: buffer.sampleRate,
      channels: buffer.numberOfChannels,
      peaks,
    };
  } finally {
    await ctx.close();
  }
}

/**
 * Goertzel energy at target frequency f over samples[start..end].
 */
function goertzelEnergy(samples: Float32Array, start: number, end: number, f: number, sr: number): number {
  const len = end - start;
  if (len <= 0) return 0;
  const omega = (2 * Math.PI * f) / sr;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0, s2 = 0;
  for (let i = start; i < end; i++) {
    const s0 = samples[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.max(0, power) / (len * len);
}

/**
 * 100% on-device offline chord, key, and BPM analyzer using Goertzel Chromagram + Viterbi HMM.
 */
export function analyzeAudioOffline(
  songId: string,
  buffer: AudioBuffer
): { analysis: SongAnalysis; chords: ChordEvent[]; sections: SongSection[] } {
  const sr = buffer.sampleRate;
  const duration = buffer.duration;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;

  // Downmix to mono Float32Array
  const mono = new Float32Array(ch0.length);
  for (let i = 0; i < ch0.length; i++) {
    mono[i] = 0.5 * (ch0[i] + ch1[i]);
  }

  // 1. Estimate BPM from 50ms RMS energy onset flux autocorrelation
  const hopSec = 0.05;
  const hopSamples = Math.max(1, Math.floor(sr * hopSec));
  const numEnv = Math.floor(mono.length / hopSamples);
  const env = new Float32Array(numEnv);
  for (let i = 0; i < numEnv; i++) {
    const st = i * hopSamples;
    const en = Math.min(mono.length, st + hopSamples);
    let sum = 0;
    for (let j = st; j < en; j += 4) sum += mono[j] * mono[j];
    env[i] = Math.sqrt(sum / Math.max(1, (en - st) / 4));
  }
  const flux = new Float32Array(numEnv);
  for (let i = 1; i < numEnv; i++) flux[i] = Math.max(0, env[i] - env[i - 1]);

  let bestBpm = 120;
  let bestLagScore = -1;
  for (let bpm = 65; bpm <= 165; bpm += 1) {
    const lag = Math.round((60 / bpm) / hopSec);
    if (lag >= numEnv) continue;
    let sc = 0;
    for (let i = 0; i < numEnv - lag; i++) sc += flux[i] * flux[i + lag];
    if (sc > bestLagScore) {
      bestLagScore = sc;
      bestBpm = bpm;
    }
  }

  const beatStep = 60 / bestBpm;
  const beats: number[] = [];
  for (let t = 0; t < duration; t += beatStep) beats.push(Number(t.toFixed(3)));
  const downbeats = beats.filter((_, idx) => idx % 4 === 0);
  const bars = downbeats.map((db, idx) => ({
    bar_number: idx + 1,
    start_time: db,
    end_time: idx + 1 < downbeats.length ? downbeats[idx + 1] : Number(duration.toFixed(3)),
  }));

  // 2. Beat-synchronous 12-bin chromagram (octaves C2..B4 = MIDI 36..71)
  const stepSec = Math.max(0.45, Math.min(0.65, beatStep));
  const numSteps = Math.max(1, Math.ceil(duration / stepSec));
  const chromas: number[][] = [];
  const stepRms: number[] = [];
  const chromaMean = new Array<number>(12).fill(0);

  for (let s = 0; s < numSteps; s++) {
    const t0 = s * stepSec;
    const t1 = Math.min(duration, (s + 1) * stepSec);
    const i0 = Math.floor(t0 * sr);
    const i1 = Math.min(mono.length, Math.floor(t1 * sr));
    // Subsample window to <= 12000 samples for fast Goertzel on long mobile tracks
    const maxWin = Math.min(i1, i0 + Math.floor(sr * 0.35));

    let rmsSum = 0;
    for (let j = i0; j < maxWin; j += 4) rmsSum += mono[j] * mono[j];
    const rms = Math.sqrt(rmsSum / Math.max(1, (maxWin - i0) / 4));
    stepRms.push(rms);

    const vec = new Array<number>(12).fill(0);
    for (let midi = 36; midi <= 71; midi++) {
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const e = goertzelEnergy(mono, i0, maxWin, freq, sr);
      vec[midi % 12] += Math.sqrt(e);
    }
    const norm = Math.hypot(...vec) + 1e-8;
    const normVec = vec.map((v) => v / norm);
    chromas.push(normVec);
    for (let pc = 0; pc < 12; pc++) chromaMean[pc] += normVec[pc] * rms;
  }

  const { key: detectedKey, confidence: keyConf } = estimateKey(chromaMean);
  const diatonic = diatonicChords(detectedKey);

  // 3. Build chord templates + priors
  const labels: string[] = [];
  const templates: number[][] = [];
  const priors: number[] = [];
  for (let pc = 0; pc < 12; pc++) {
    for (const q of CHORD_QUALITIES) {
      const lbl = `${SHARP_NOTES[pc]}${q.suffix}`;
      const vec = new Array<number>(12).fill(0);
      q.intervals.forEach((iv, idx) => {
        vec[(pc + iv) % 12] = q.weights[idx];
      });
      const norm = Math.hypot(...vec) || 1;
      templates.push(vec.map((v) => v / norm));
      labels.push(lbl);
      let p = q.isTriad ? 0.075 : 0.0;
      if (diatonic.has(lbl)) p += 0.055;
      priors.push(p);
    }
  }
  labels.push("N");
  const nIdx = labels.length - 1;
  const maxRms = Math.max(...stepRms, 1e-5);

  // 4. Score + Viterbi smoothing
  const numStates = labels.length;
  const logProbs: number[][] = [];
  const rawSims: number[][] = [];
  for (let s = 0; s < numSteps; s++) {
    const cVec = chromas[s];
    const sims = templates.map((tpl) => tpl.reduce((acc, v, idx) => acc + v * cVec[idx], 0));
    rawSims.push(sims);
    const scores = sims.map((v, idx) => v + priors[idx]);
    const isQuiet = stepRms[s] < 0.06 * maxRms;
    scores.push(isQuiet ? 1.25 : 0.35);

    const maxS = Math.max(...scores);
    const temp = 0.05;
    const exps = scores.map((v) => Math.exp((v - maxS) / temp));
    const sumE = exps.reduce((a, b) => a + b, 0);
    logProbs.push(exps.map((e) => Math.log(Math.max(e / sumE, 1e-9))));
  }

  const stayProb = 0.58;
  const logStay = Math.log(stayProb);
  const logSwitch = Math.log((1 - stayProb) / (numStates - 1));
  const dp: number[][] = Array.from({ length: numSteps }, () => new Array(numStates).fill(0));
  const back: number[][] = Array.from({ length: numSteps }, () => new Array(numStates).fill(0));
  dp[0] = [...logProbs[0]];

  for (let t = 1; t < numSteps; t++) {
    let bestPrev = 0;
    for (let k = 1; k < numStates; k++) {
      if (dp[t - 1][k] > dp[t - 1][bestPrev]) bestPrev = k;
    }
    const switchBase = dp[t - 1][bestPrev] + logSwitch;
    for (let k = 0; k < numStates; k++) {
      const stayVal = dp[t - 1][k] + logStay;
      if (stayVal >= switchBase) {
        dp[t][k] = stayVal + logProbs[t][k];
        back[t][k] = k;
      } else {
        dp[t][k] = switchBase + logProbs[t][k];
        back[t][k] = bestPrev;
      }
    }
  }

  const path = new Array<number>(numSteps);
  let lastBest = 0;
  for (let k = 1; k < numStates; k++) {
    if (dp[numSteps - 1][k] > dp[numSteps - 1][lastBest]) lastBest = k;
  }
  path[numSteps - 1] = lastBest;
  for (let t = numSteps - 2; t >= 0; t--) {
    path[t] = back[t + 1][path[t + 1]];
  }

  // Group contiguous chords & calibrate confidence
  const rawSegs: { start: number; end: number; chord: string; conf: number }[] = [];
  for (let s = 0; s < numSteps; s++) {
    const st = Number((s * stepSec).toFixed(3));
    const et = Number(Math.min(duration, (s + 1) * stepSec).toFixed(3));
    const state = path[s];
    const lbl = labels[state];
    let conf = 0.85;
    if (state !== nIdx) {
      const bestSim = rawSims[s][state];
      conf = Math.min(0.98, Math.max(0.38, 0.38 + 0.58 * Math.max(0, (bestSim - 0.55) / 0.40)));
    }
    if (rawSegs.length > 0 && rawSegs[rawSegs.length - 1].chord === lbl) {
      const prev = rawSegs[rawSegs.length - 1];
      const d1 = prev.end - prev.start;
      const d2 = et - st;
      prev.conf = Number(((prev.conf * d1 + conf * d2) / Math.max(d1 + d2, 1e-6)).toFixed(3));
      prev.end = et;
    } else {
      rawSegs.push({ start: st, end: et, chord: lbl, conf: Number(conf.toFixed(3)) });
    }
  }

  const chords: ChordEvent[] = rawSegs.map((seg, idx) => ({
    id: crypto.randomUUID(),
    song_id: songId,
    source_stem_id: null,
    start_time: seg.start,
    end_time: seg.end,
    chord_name: seg.chord,
    confidence: seg.conf,
    beat_position: null,
    bar_position: null,
    manually_edited: false,
    sort_order: idx,
  }));

  const sections: SongSection[] = [
    {
      id: crypto.randomUUID(),
      song_id: songId,
      section_name: "Main",
      start_time: 0,
      end_time: Number(duration.toFixed(3)),
      sort_order: 0,
    },
  ];

  const analysis: SongAnalysis = {
    id: crypto.randomUUID(),
    song_id: songId,
    source_stem_id: null,
    detected_key: detectedKey,
    key_confidence: keyConf,
    bpm: bestBpm,
    time_signature: "4/4",
    beats,
    downbeats,
    bars,
    analyzer_name: "sonoriff-offline-hmm",
    analysis_version: "2.0.0",
    chords,
    sections,
  };

  return { analysis, chords, sections };
}

/**
 * 100% offline 4-stem DSP separator using Web Audio OfflineAudioContext.
 */
export async function separateStemsOffline(
  buffer: AudioBuffer
): Promise<{ instrument: "vocals" | "drums" | "bass" | "other"; blob: Blob; peaks: number[] }[]> {
  const sr = buffer.sampleRate;
  const len = buffer.length;

  const renderFiltered = async (
    setup: (ctx: OfflineAudioContext, src: AudioBufferSourceNode) => AudioNode
  ): Promise<{ blob: Blob; peaks: number[] }> => {
    const offline = new OfflineAudioContext(2, len, sr);
    const src = offline.createBufferSource();
    src.buffer = buffer;
    const out = setup(offline, src);
    out.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return { blob: encodeWavBlob(rendered), peaks: computePeaksFromBuffer(rendered, 120) };
  };

  // 1. Bass (< 180 Hz)
  const bass = await renderFiltered((ctx, src) => {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 180;
    lp.Q.value = 0.707;
    src.connect(lp);
    return lp;
  });

  // 2. Vocals (bandpass 260 Hz - 3800 Hz)
  const vocals = await renderFiltered((ctx, src) => {
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 260;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3800;
    src.connect(hp);
    hp.connect(lp);
    return lp;
  });

  // 3. Drums (high-frequency percussion > 4200 Hz + low punch)
  const drums = await renderFiltered((ctx, src) => {
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 4200;
    src.connect(hp);
    return hp;
  });

  // 4. Other (mid-range accompaniment 180 Hz - 4200 Hz)
  const other = await renderFiltered((ctx, src) => {
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1100;
    bp.Q.value = 0.6;
    src.connect(bp);
    return bp;
  });

  return [
    { instrument: "vocals", ...vocals },
    { instrument: "drums", ...drums },
    { instrument: "bass", ...bass },
    { instrument: "other", ...other },
  ];
}
