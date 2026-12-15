"""Optional StemConsole external API provider (server-side API key only)."""

import time
from pathlib import Path
from typing import Callable, List, Optional

import httpx
import soundfile as sf

from app.config import get_settings
from app.services.audio_io import compute_waveform_peaks
from app.services.stem_separation.base import StemOutput, StemSeparationProvider


class StemConsoleProvider(StemSeparationProvider):
    name = "stemconsole"

    def __init__(self):
        settings = get_settings()
        self.api_key = settings.stemconsole_api_key.strip()
        self.base_url = settings.stemconsole_api_base_url.rstrip("/")

    def is_available(self) -> bool:
        return bool(self.api_key)

    def separate(
        self,
        audio_path: Path,
        output_dir: Path,
        mode: str = "4stem",
        progress_cb: Optional[Callable[[int, str], None]] = None,
    ) -> List[StemOutput]:
        if not self.is_available():
            raise RuntimeError("STEMCONSOLE_API_KEY is not configured on the backend.")

        output_dir.mkdir(parents=True, exist_ok=True)
        headers = {"Authorization": f"Bearer {self.api_key}"}

        if progress_cb:
            progress_cb(15, "Uploading track to StemConsole...")

        with httpx.Client(timeout=120.0, headers=headers) as client:
            with open(audio_path, "rb") as f:
                resp = client.post(
                    f"{self.base_url}/splits",
                    files={"file": (audio_path.name, f, "application/octet-stream")},
                    data={"mode": mode},
                )
            if resp.status_code >= 400:
                raise RuntimeError(f"StemConsole upload failed ({resp.status_code}): {resp.text[:200]}")
            split_data = resp.json()
            split_id = split_data.get("id") or split_data.get("split_id")
            if not split_id:
                raise RuntimeError("StemConsole response missing split ID.")

            # Poll for completion
            stems_payload = None
            for attempt in range(90):
                status_resp = client.get(f"{self.base_url}/splits/{split_id}")
                status_resp.raise_for_status()
                body = status_resp.json()
                state = body.get("status", "")
                if progress_cb:
                    progress_cb(min(80, 25 + attempt), f"StemConsole processing ({state})...")
                if state in {"completed", "done", "ready"}:
                    stems_payload = body.get("stems", {})
                    break
                if state in {"failed", "error"}:
                    raise RuntimeError(f"StemConsole job failed: {body.get('error', 'Unknown error')}")
                time.sleep(2.0)

            if not stems_payload:
                raise RuntimeError("StemConsole separation timed out.")

            outputs: List[StemOutput] = []
            for inst_name, url in stems_payload.items():
                dl = client.get(url)
                dl.raise_for_status()
                out_path = output_dir / f"{inst_name}.wav"
                out_path.write_bytes(dl.content)
                samples, sr = sf.read(str(out_path), dtype="float32")
                dur = round(float(len(samples) / sr), 3) if sr > 0 else 0.0
                outputs.append(
                    StemOutput(
                        instrument_name=inst_name,
                        file_path=out_path,
                        duration=dur,
                        sample_rate=int(sr),
                        waveform_peaks=compute_waveform_peaks(samples, num_bins=600),
                        model_name=f"stemconsole-{mode}",
                        is_experimental=(inst_name in {"guitar", "piano"}),
                    )
                )
            return outputs
