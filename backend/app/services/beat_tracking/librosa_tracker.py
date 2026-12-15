"""CPU-friendly beat, BPM, bar, and structural section tracker using librosa."""

from pathlib import Path
from typing import Dict, List

import librosa
import numpy as np

from app.services.beat_tracking.base import BeatTracker, BeatTrackingResult, SectionProposal


class LibrosaBeatTracker(BeatTracker):
    name = "librosa"

    def track(self, audio_path: Path) -> BeatTrackingResult:
        y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
        duration = float(len(y) / sr) if sr > 0 else 0.0
        if len(y) == 0 or duration <= 0.1:
            return BeatTrackingResult(bpm=120.0, time_signature="4/4", tracker_name=self.name)

        onset_env = librosa.onset.onset_strength(y=y, sr=sr)
        tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, units="frames")

        bpm_val = float(np.atleast_1d(tempo)[0]) if tempo is not None else 120.0
        if bpm_val <= 1.0 or np.isnan(bpm_val):
            bpm_val = 120.0

        beats = [round(float(t), 3) for t in librosa.frames_to_time(beat_frames, sr=sr)]
        if len(beats) < 2:
            # Synthesize fallback beat grid from BPM if track is ambient/beatless
            step = 60.0 / bpm_val
            beats = [round(t, 3) for t in np.arange(0.0, duration, step)]

        # Estimate 3/4 vs 4/4 meter from beat-synchronous onset energy
        time_sig = "4/4"
        beats_per_bar = 4
        if len(beat_frames) >= 12:
            beat_strengths = onset_env[np.minimum(beat_frames, len(onset_env) - 1)]
            score_4 = float(np.mean(beat_strengths[::4])) if len(beat_strengths[::4]) else 0.0
            score_3 = float(np.mean(beat_strengths[::3])) if len(beat_strengths[::3]) else 0.0
            if score_3 > score_4 * 1.15:
                time_sig = "3/4"
                beats_per_bar = 3

        downbeats = [beats[i] for i in range(0, len(beats), beats_per_bar)]
        bars: List[Dict] = []
        for idx, db_start in enumerate(downbeats):
            db_end = downbeats[idx + 1] if idx + 1 < len(downbeats) else round(duration, 3)
            bars.append(
                {
                    "bar_number": idx + 1,
                    "start_time": db_start,
                    "end_time": db_end,
                }
            )

        # Conservative structural segmentation (users can rename Section 1/2/etc.)
        sections: List[SectionProposal] = []
        if duration >= 12.0:
            try:
                chroma = librosa.feature.chroma_stft(y=y, sr=sr, n_fft=2048, hop_length=2048)
                n_clusters = max(2, min(6, int(duration // 18) + 1))
                bounds = librosa.segment.agglomerative(chroma, k=n_clusters)
                bound_times = [round(float(t), 3) for t in librosa.frames_to_time(bounds, sr=sr, hop_length=2048)]
                bound_times = sorted(set([0.0] + [t for t in bound_times if 2.0 < t < duration - 2.0] + [round(duration, 3)]))
                for i in range(len(bound_times) - 1):
                    label = "Intro" if i == 0 and (bound_times[1] - bound_times[0]) <= 18.0 else f"Section {i + 1}"
                    sections.append(
                        SectionProposal(
                            section_name=label,
                            start_time=bound_times[i],
                            end_time=bound_times[i + 1],
                        )
                    )
            except Exception:
                sections = [SectionProposal(section_name="Full Song", start_time=0.0, end_time=round(duration, 3))]
        else:
            sections = [SectionProposal(section_name="Full Song", start_time=0.0, end_time=round(duration, 3))]

        return BeatTrackingResult(
            bpm=round(bpm_val, 1),
            time_signature=time_sig,
            beats=beats,
            downbeats=downbeats,
            bars=bars,
            sections=sections,
            tracker_name=self.name,
        )
