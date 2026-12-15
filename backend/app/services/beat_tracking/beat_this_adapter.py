"""Optional CPJKU/beat_this adapter (MIT code & weights)."""

from pathlib import Path
from typing import Dict, List

import numpy as np

from app.services.beat_tracking.base import BeatTracker, BeatTrackingResult, SectionProposal


class BeatThisTracker(BeatTracker):
    name = "beat_this"

    def __init__(self, checkpoint: str = "final0", device: str = "cpu"):
        try:
            from beat_this.inference import File2Beats
        except ImportError as exc:
            raise RuntimeError(
                "beat_this is not installed. Install it via requirements-ml.txt to enable BeatThisTracker."
            ) from exc
        self.predictor = File2Beats(checkpoint_path=checkpoint, device=device, dbn=False)

    def track(self, audio_path: Path) -> BeatTrackingResult:
        import soundfile as sf

        info = sf.info(str(audio_path))
        duration = round(float(info.duration), 3)

        beats_arr, downbeats_arr = self.predictor(str(audio_path))
        beats = [round(float(t), 3) for t in beats_arr]
        downbeats = [round(float(t), 3) for t in downbeats_arr]

        bpm = 120.0
        if len(beats) >= 2:
            ibis = np.diff(beats)
            median_ibi = float(np.median(ibis))
            if median_ibi > 0:
                bpm = round(60.0 / median_ibi, 1)

        bars: List[Dict] = []
        for idx, db_start in enumerate(downbeats):
            db_end = downbeats[idx + 1] if idx + 1 < len(downbeats) else duration
            bars.append({"bar_number": idx + 1, "start_time": db_start, "end_time": db_end})

        time_sig = "4/4"
        if len(downbeats) >= 2 and len(beats) >= 4:
            first_bar_beats = sum(1 for b in beats if downbeats[0] - 0.05 <= b < downbeats[1] - 0.05)
            if first_bar_beats in (3, 4, 6):
                time_sig = f"{first_bar_beats}/4"

        return BeatTrackingResult(
            bpm=bpm,
            time_signature=time_sig,
            beats=beats,
            downbeats=downbeats,
            bars=bars,
            sections=[SectionProposal(section_name="Full Song", start_time=0.0, end_time=duration)],
            tracker_name=self.name,
        )
