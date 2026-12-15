"""Abstract interface for ChordAI chord recognition models."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional


@dataclass
class ChordPrediction:
    start_time: float
    end_time: float
    chord_name: str
    confidence: float
    beat_position: Optional[float] = None
    bar_position: Optional[int] = None


@dataclass
class ChordAnalysisResult:
    detected_key: str
    key_confidence: float
    chords: List[ChordPrediction] = field(default_factory=list)
    analyzer_name: str = "unknown"
    analysis_version: str = "1.0.0"


class ChordAnalyzer(ABC):
    """Modular chord analyzer interface so BTC or other models can swap in cleanly."""

    name: str = "base"
    version: str = "1.0.0"

    @abstractmethod
    def analyze(
        self,
        audio_path: Path,
        beats: Optional[List[float]] = None,
        bars: Optional[List[dict]] = None,
    ) -> ChordAnalysisResult:
        """Analyze audio at `audio_path` and return detected key + time-aligned chords."""
        raise NotImplementedError
