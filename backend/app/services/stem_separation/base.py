"""Abstract interface for instrument stem separation providers."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, List, Optional


@dataclass
class StemOutput:
    instrument_name: str
    file_path: Path
    duration: float
    sample_rate: int
    waveform_peaks: List[float]
    model_name: str
    is_experimental: bool = False


class StemSeparationProvider(ABC):
    name: str = "base"

    @abstractmethod
    def is_available(self) -> bool:
        raise NotImplementedError

    @abstractmethod
    def separate(
        self,
        audio_path: Path,
        output_dir: Path,
        mode: str = "4stem",
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> List[StemOutput]:
        raise NotImplementedError
