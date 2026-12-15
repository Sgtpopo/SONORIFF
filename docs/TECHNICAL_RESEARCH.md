# Technical Research — ChordAI

This document summarizes our technical investigation into the models, audio-processing pipelines, and external APIs evaluated for **ChordAI**. All findings are grounded in official repositories, published papers, and verified API documentation.

---

## 1. Chord Recognition: BTC-ISMIR19 & Harmonic CQT+HMM

### 1.1 BTC (Bi-Directional Transformer for Musical Chord Recognition)
- **Official Repository:** [jayg996/BTC-ISMIR19](https://github.com/jayg996/BTC-ISMIR19) (ISMIR 2019, Park et al.)
- **Architecture:**
  - Converts raw audio to **22,050 Hz mono** and computes a **Constant-Q Transform (CQT)** with `n_bins=144`, `bins_per_octave=24` (quarter-tone resolution across 6 octaves), and `hop_length=2048` (~10.77 frames/sec), followed by log-amplitude normalization.
  - Feeds 10-second sequence windows (or dynamic sequence lengths in ONNX exports) through positional encoding and **Bi-Directional Multi-Head Self-Attention** blocks combined with position-wise feed-forward/convolutional layers. Bi-directional attention allows the model to resolve ambiguous harmonies using both past and future musical context.
  - A linear projection maps hidden states to either **25 classes** (12 major + 12 minor + `N`) or **170 classes** (`large_voca`: 12 roots × 14 chord qualities [`maj`, `min`, `dim`, `aug`, `min6`, `maj6`, `min7`, `min-maj7`, `maj7`, `7`, `dim7`, `hdim7`, `sus2`, `sus4`] + `N` [No Chord] + `X` [Unknown]).
- **Confidence & Timestamps:**
  - Softmax over output logits yields per-frame probability distributions; the top class probability provides a calibrated frame-level confidence score.
  - Frame indices convert to timestamps via `t = frame_idx * hop_length / sample_rate`.
- **Smoothing:**
  - Raw framewise argmax predictions can flicker on transients or passing tones. Applying **Viterbi / Hidden Markov Model (HMM) decoding** with a high self-transition probability, minimum segment duration filtering, and beat-grid snapping eliminates rapid label jitter.
- **Browser (ONNX Runtime Web / WASM) vs. Python Inference Service:**
  - While community ONNX exports (`btc_chords.onnx`, `[Batch, SeqLen, 144] -> [Batch, SeqLen, 170]`) can technically run in ONNX Runtime Web, computing a 144-bin CQT in browser JavaScript/WASM is slower and memory-heavy for long songs, and would expose model assets directly to clients.
  - Running chord recognition in a **Python inference service** (FastAPI + background worker) alongside `librosa` and `ffmpeg` is significantly more practical: it handles arbitrary audio formats (MP3, WAV, FLAC, M4A, AAC, OGG), performs harmonic/percussive source separation (`HPSS`) before chroma/CQT extraction, and keeps model weights server-side.
- **CPU & Memory Requirements:**
  - BTC inference on CPU is lightweight (typically < 1 GB RAM, ~1–4 seconds for a 3-minute song on modern multi-core CPUs).

### 1.2 Licensing Audit & Modular `ChordAnalyzer` Design
- **Important Finding:** While `jayg996/BTC-ISMIR19` source code is **MIT licensed**, the official repository does not bundle weights directly, and the original models were trained on **Isophonics, Robbie Williams, and UsPop2002** datasets (where underlying audio is copyrighted and annotations carry academic/research terms).
- **Decision:** ChordAI does **not** silently bundle restricted pretrained checkpoints. Instead:
  1. We define a clean `ChordAnalyzer` abstract base class (`backend/app/services/chord_recognition/base.py`).
  2. Our default built-in engine is `HarmonicTemplateHMMAnalyzer` — a deterministic, zero-restriction signal-processing + music-theory HMM recognizer using `librosa` HPSS, harmonic CQT chroma + bass-register CQT, Krumhansl-Schmuckler key estimation, softmax confidence scoring, Viterbi smoothing, uncertainty simplification (falling back to simpler triads when 7th/extended margins are narrow), and `N` (No Chord) detection on percussive/silent passages.
  3. We provide a real `BTCChordAnalyzer` adapter (`btc_adapter.py`) supporting ONNX Runtime / PyTorch checkpoints when the user explicitly supplies a legally cleared checkpoint via `CHORD_ANALYZER=btc` and `BTC_MODEL_PATH`.

---

## 2. Beat, Downbeat, and Tempo Detection: Beat This! & Librosa

- **Official Repository:** [CPJKU/beat_this](https://github.com/CPJKU/beat_this) (ISMIR 2024, Foscarin et al., JKU Linz)
- **Key Capabilities:**
  - Predicts continuous framewise activations for both **beats** and **downbeats** (measure boundaries) directly from audio without requiring `madmom`'s non-commercial Dynamic Bayesian Network (DBN) postprocessing.
  - Generalizes well across tempo variations, solo instruments, and complex meters.
  - **BPM & Bars:** Peak-picking on activations yields beat and downbeat timestamps; median inter-beat intervals give BPM, and grouping beats between downbeats yields musical bars and estimated time signatures.
- **Licensing:**
  - Source code and published pretrained weights (`final0`, `small0`) are released under the **MIT License**, though the repository notes that some underlying training audio datasets carry copyright or Creative Commons terms.
- **Architecture in ChordAI:**
  - `BeatTracker` ABC (`backend/app/services/beat_tracking/base.py`) supports:
    1. `LibrosaBeatTracker` (default CPU-ready, zero extra weight downloads): computes tempo/BPM, beat timestamps, meter estimation (`4/4` vs `3/4`) via beat-synchronous onset autocorrelation, downbeats, bars, and agglomerative structural section boundaries.
    2. `BeatThisTracker` (`beat_this_adapter.py`): optional drop-in adapter when `beat_this` and `torch` are installed (`BEAT_TRACKER=beat_this`).
  - **Beat Alignment:** Detected chord boundaries are snapped to nearby beats or half-beats (within a configurable tolerance window, e.g., `±180 ms`) so chord changes align with the actual musical rhythm rather than arbitrary fixed-width windows.

---

## 3. Music Source Separation: Demucs & BS-RoFormer

### 3.1 Demucs (`adefossez/demucs`)
- **Official Maintained Fork:** [adefossez/demucs](https://github.com/adefossez/demucs) (continuation of the archived `facebookresearch/demucs`).
- **Models:**
  - `htdemucs` (Hybrid Transformer Demucs v4): 4-stem separation (**Vocals, Drums, Bass, Other**). Combines time-domain and spectrogram-domain U-Nets with a cross-domain Transformer.
  - `htdemucs_ft`: Fine-tuned 4-stem variant with higher SDR quality at ~4× inference cost.
  - `htdemucs_6s`: 6-stem variant adding **Guitar** and **Piano** alongside Vocals, Drums, Bass, and Other.
- **Limitations & Expected Artifacts:**
  - Source separation from a finished stereo mix is an ill-posed inverse problem. Even state-of-the-art models exhibit **bleed** (e.g., snare transient bleed in vocals, reverb tails in `other`), **phase/swirling artifacts**, and frequency masking.
  - Specifically for **`htdemucs_6s`**, community evaluations consistently report that **guitar and piano isolation is experimental** and frequently suffers from cross-bleed (e.g., distorted guitars bleeding into `other` or `vocals`, or acoustic guitar/piano sharing harmonic partials). ChordAI explicitly flags 6-stem guitar/piano tracks as experimental in the UI.
- **Hardware Requirements:**
  - GPU (CUDA) processes a 3–4 minute song in seconds; CPU-only execution works reliably (6–16 GB RAM recommended) but takes longer (typically 1–3+ minutes depending on CPU cores and model).
- **Licensing:**
  - Code is **MIT**, but pretrained weights were trained on `MUSDB18-HQ` and related datasets restricted to **non-commercial / research** use.

### 3.2 BS-RoFormer (Alternative)
- **Architecture:** Band-Split Rotary Position Embedding Transformer (ByteDance AI Labs; community implementations via `python-audio-separator` / UVR).
- **Comparison:** Excels at ultra-clean 2-stem vocal/instrumental separation with fewer phase artifacts than Demucs, while Demucs remains the standard single-pass multi-stem (4-stem / 6-stem) workhorse.

### 3.3 Built-in CPU Fallback (`SpectralFallbackProvider`)
- For environments without PyTorch/Demucs installed, ChordAI includes a transparent **CPU DSP 4-stem separator** (`spectral_fallback.py`) combining Harmonic/Percussive Source Separation (HPSS), mid/side stereo imaging, and Butterworth/Linkwitz-Riley frequency-band splitting to produce synchronized `vocals`, `drums`, `bass`, and `other` WAV files with exact duration and sample-rate parity. The UI clearly labels when the spectral fallback is used vs. neural Demucs.

---

## 4. External API Research: StemConsole

- **Reference:** [stemconsole.ai/developers](https://stemconsole.ai/developers/)
- **Findings:**
  - StemConsole primarily exposes a hosted remote **Model Context Protocol (MCP)** server and Agent-to-Agent (A2A) integration rather than a traditional unauthenticated public REST API.
  - **Authentication:** OAuth / hosted account handshake for AI clients, or **Bearer token / API key** for programmatic clients.
  - **Capabilities:** Supports `split_songs` (batching 1–10 songs), `get_split` (status & result retrieval), `get_batch`, library/setlist management, direct uploads (up to 100 MB, or 200 MB chunked), and 2-stem / 4-stem / 6-stem models.
  - **Pricing/Tiers:** Free tier (limited monthly splits, MP3 output) and Pro/credit tiers (WAV/ZIP, 6-stem separation).
- **Integration Strategy:**
  - Implemented as an optional `StemConsoleProvider` behind `StemSeparationProvider`, reading `STEMCONSOLE_API_KEY` and `STEMCONSOLE_API_BASE_URL` strictly on the backend. Never exposed to frontend JS, and never a mandatory dependency.
