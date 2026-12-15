"""Abstract interface for beat, tempo, downbeat, and bar tracking."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List


@dataclass
class SectionProposal:
    section_name: str
    start_time: float
    end_time: float


@dataclass
class BeatTrackingResult:
    bpm: float
    time_signature: str
    beats: List[float] = field(default_factory=list)
    downbeats: List[float] = field(default_factory=list)
    bars: List[Dict] = field(default_factory=list)
    sections: List[SectionProposal] = field(default_factory=list)
    tracker_name: str = "unknown"


class BeatTracker(ABC):
    name: str = "base"

    @abstractmethod
    def track(self, audio_path: Path) -> BeatTrackingResult:
        raise NotImplementedError
