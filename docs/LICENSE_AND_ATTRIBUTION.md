# License & Attribution — ChordAI

ChordAI strictly distinguishes between **open-source code licenses** and **pretrained model weight / training-data terms**. Restricted weights are never silently bundled into this repository.

---

## 1. Core Application Dependencies

| Component | License | Notes |
| :--- | :--- | :--- |
| **FastAPI / Starlette / Pydantic** | MIT | Backend web framework and validation |
| **SQLAlchemy / Alembic** | MIT | Database ORM and migrations |
| **Next.js / React / Tailwind CSS** | MIT | Frontend web application |
| **Librosa** | ISC | Audio feature extraction, HPSS, CQT, beat tracking |
| **SciPy / NumPy / SoundFile** | BSD-3-Clause | Numerical processing and WAV I/O |
| **FFmpeg (via `imageio-ffmpeg`)** | LGPL / GPL (binary) | Audio decoding/normalization via subprocess |
| **ReportLab** | BSD | Server-side PDF chord sheet generation |

---

## 2. Optional AI Model & External Service Licensing

### A. BTC-ISMIR19 (`jayg996/BTC-ISMIR19`)
- **Code License:** MIT License.
- **Paper License:** CC BY 4.0.
- **Training Data & Weights Notice:** The original BTC models were trained on the Isophonics, Robbie Williams, and UsPop2002 chord datasets. Because the underlying audio recordings are copyrighted, ChordAI does **not** redistribute or auto-download BTC checkpoints. Operators wishing to use BTC must supply their own legally cleared checkpoint via `BTC_MODEL_PATH`.

### B. Beat This! (`CPJKU/beat_this`)
- **Code & Pretrained Weights License:** MIT License.
- **Dataset Caveat:** As documented in the `CPJKU/beat_this` repository, some audio datasets used during training are subject to copyright or Creative Commons terms. Operators should review suitability for their commercial deployment.

### C. Demucs (`adefossez/demucs`)
- **Code License:** MIT License.
- **Pretrained Weights Notice:** Standard `htdemucs` and `htdemucs_6s` weights were trained on `MUSDB18-HQ` and related datasets that carry **non-commercial / academic research** restrictions. ChordAI does not bundle Demucs weights; users can install `demucs` via `requirements-ml.txt` for local/personal/research use, or swap in a commercially licensed provider via `StemSeparationProvider`.

### D. StemConsole (`stemconsole.ai`)
- Optional external cloud separation provider. Requires a user-supplied `STEMCONSOLE_API_KEY` configured in backend environment variables and is subject to StemConsole's Terms of Service.

---

## 3. Lyrics & Chord Sheet Content Policy

- ChordAI **never** scrapes Ultimate Guitar or any third-party copyrighted lyrics/tab database.
- Users enter, paste, or import (`.pro` ChordPro) their own lyrics or properly licensed material.
- Automatic chord recognition operates independently of lyrics.
