# Model & API Comparison — ChordAI

## 1. Chord Recognition Engines

| Criterion | `HarmonicTemplateHMMAnalyzer` (Built-in Default) | `BTCChordAnalyzer` (`BTC-ISMIR19`, Optional) |
| :--- | :--- | :--- |
| **Mechanism** | HPSS harmonic separation + CQT chroma + bass CQT + cosine similarity + Viterbi HMM | Bi-Directional Transformer on 144-bin log-CQT (`22050 Hz`, `hop=2048`) |
| **Chord Vocabulary** | 12 roots × 13 qualities (`maj`, `min`, `7`, `maj7`, `min7`, `dim`, `hdim7`, `aug`, `sus2`, `sus4`, `6`, `min6`, `minmaj7`) + `N` | 170 classes (12 roots × 14 qualities + `N` + `X`) or 25-class small voca |
| **Confidence Scores** | Temperature-scaled softmax probability + uncertainty triad simplification | Framewise softmax logit probabilities |
| **CPU Speed (3-min song)** | Fast (~1–3s on CPU) | Fast–Moderate (~2–6s on CPU) |
| **Licensing Status** | 100% permissive (pure signal processing + `librosa` ISC) | Code is MIT; pretrained weights trained on academic/copyrighted datasets (requires user-supplied checkpoint) |
| **Deployment Readiness** | Works out-of-the-box with zero external weights | Plugs into `ChordAnalyzer` via `CHORD_ANALYZER=btc` + `BTC_MODEL_PATH` |

---

## 2. Beat, Tempo & Downbeat Trackers

| Criterion | `LibrosaBeatTracker` (Built-in Default) | `BeatThisTracker` (`CPJKU/beat_this`, Optional) |
| :--- | :--- | :--- |
| **Mechanism** | Onset strength envelope + dynamic programming beat tracking + autocorrelation meter | Neural spectrogram model + peak-picking (no DBN required) |
| **Outputs** | BPM, beats, estimated time signature (`4/4`, `3/4`), downbeats, bars, structural sections | BPM, high-precision beats & downbeats (handles tempo/meter shifts) |
| **Dependencies** | `librosa`, `scipy`, `numpy` | `torch`, `beat_this` + MIT pretrained weights |
| **Licensing** | ISC (`librosa`) | MIT code & weights (dataset caveat noted by authors) |

---

## 3. Music Source Separation Providers

| Criterion | `SpectralFallbackProvider` (Built-in) | `DemucsProvider` (`htdemucs` / `htdemucs_6s`) | `BS-RoFormer` (Alternative) | `StemConsoleProvider` (Optional API) |
| :--- | :--- | :--- | :--- | :--- |
| **Stems** | 4 stems (`vocals`, `drums`, `bass`, `other`) | 4 stems (`htdemucs`) or 6 stems (`htdemucs_6s`: + `guitar`, `piano`) | Primarily 2-stem (Vocals/Inst) or specialized multi-stem | 2, 4, or 6 stems |
| **Quality** | Basic DSP separation (noticeable bleed; useful when PyTorch is absent) | High-quality 4-stem; 6-stem guitar/piano are experimental with bleed | State-of-the-art vocal/instrumental clarity | High-quality cloud separation |
| **Hardware** | Low CPU, < 500 MB RAM, seconds | GPU recommended; CPU works (1–4 min per song, 4–8 GB RAM) | GPU strongly recommended | Cloud-hosted (zero local GPU/RAM) |
| **Cost / License** | Free, permissive DSP | MIT code; weights non-commercial (`MUSDB18-HQ`) | Open-source code; check per-checkpoint license | Paid/credit tiers (`$6.99/mo` or credits; free tier limited) |
| **Privacy** | 100% local | 100% local | 100% local | Uploads audio to external StemConsole servers |
