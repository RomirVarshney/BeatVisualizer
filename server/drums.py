"""Drum-stem separation with Demucs. Audio stays on this machine."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import torch

_model = None
_device = "cpu"
_lock = None


def status() -> dict:
    return {
        "ready": _model is not None,
        "device": _device if _model is not None else None,
        "model": os.environ.get("DEMUCS_MODEL", "htdemucs") if _model is not None else None,
    }


def load_model() -> None:
    """Load htdemucs once. Tries the GPU, then the CPU if that fails."""
    global _model, _device, _lock
    import threading

    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    _lock = threading.Lock()
    name = os.environ.get("DEMUCS_MODEL", "htdemucs")
    requested = os.environ.get("DEMUCS_DEVICE", "").strip()
    if requested:
        candidates = [requested]
    else:
        candidates = ["mps", "cpu"] if torch.backends.mps.is_available() else ["cpu"]

    last_error: Exception | None = None
    for device in candidates:
        try:
            model = get_model(name)
            model.to(device)
            model.eval()
            _warmup(model, device, apply_model)
            _model = model
            _device = device
            print(f"demucs ready: {name} on {device} sources={list(model.sources)}", flush=True)
            return
        except Exception as exc:  # noqa: BLE001 - fall back to the next device
            last_error = exc
            print(f"demucs could not start on {device}: {exc}", flush=True)
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
    raise RuntimeError(f"Could not load Demucs ({last_error})")


def _warmup(model, device: str, apply_model) -> None:
    seconds = 8
    dummy = torch.zeros(1, model.audio_channels, int(model.samplerate * seconds))
    with torch.inference_mode():
        apply_model(model, dummy, device=device, shifts=0, split=True, overlap=0.25, progress=False)


def separate_drums(data: bytes, filename: str) -> bytes:
    if _model is None or _lock is None:
        raise RuntimeError("The drum model is still loading")

    from demucs.apply import apply_model
    from demucs.audio import AudioFile, save_audio

    suffix = Path(filename).suffix.lower()
    if suffix not in {".wav", ".mp3", ".flac", ".m4a", ".aac", ".ogg", ".aiff", ".aif", ".mp4"}:
        suffix = ".wav"

    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / f"mix{suffix}"
        destination = Path(folder) / "drums.wav"
        source.write_bytes(data)
        mix = _read_mix(source, AudioFile)
        drums = _run(mix, apply_model)
        save_audio(drums, destination, _model.samplerate, clip="rescale")
        return destination.read_bytes()


def _read_mix(path: Path, audio_file_cls) -> torch.Tensor:
    assert _model is not None
    try:
        wav = audio_file_cls(path).read(
            streams=0,
            samplerate=_model.samplerate,
            channels=_model.audio_channels,
        )
    except Exception:
        import torchaudio
        from demucs.audio import convert_audio

        wav, sample_rate = torchaudio.load(str(path))
        wav = convert_audio(wav, sample_rate, _model.samplerate, _model.audio_channels)
    if wav.dim() == 1:
        wav = wav[None]
    return wav


def _move_to_cpu() -> None:
    global _device
    assert _model is not None
    _model.to("cpu")
    _device = "cpu"


def _apply(normalized: torch.Tensor, apply_model) -> torch.Tensor:
    assert _model is not None and _lock is not None
    with _lock, torch.inference_mode():
        return apply_model(
            _model,
            normalized[None],
            device=_device,
            shifts=1,
            split=True,
            overlap=0.25,
            progress=False,
        )[0]


def _run(wav: torch.Tensor, apply_model) -> torch.Tensor:
    assert _model is not None and _lock is not None
    original = wav.shape[-1]
    segment = float(getattr(_model, "segment", 7.8) or 7.8)
    minimum = int(_model.samplerate * segment)
    if wav.shape[-1] < minimum:
        wav = torch.nn.functional.pad(wav, (0, minimum - wav.shape[-1]))

    reference = wav.mean(0)
    std = reference.std().clamp_min(1e-8)
    normalized = (wav - reference.mean()) / std
    try:
        sources = _apply(normalized, apply_model)
    except RuntimeError:
        if _device == "cpu":
            raise
        print("drum separation failed on the GPU, retrying on CPU", flush=True)
        _move_to_cpu()
        sources = _apply(normalized, apply_model)
    if not torch.isfinite(sources).all() and _device != "cpu":
        print("drum stem was not finite, retrying on CPU", flush=True)
        _move_to_cpu()
        sources = _apply(normalized, apply_model)
    sources = sources * std + reference.mean()
    drum_index = list(_model.sources).index("drums")
    drums = sources[drum_index][..., :original].cpu()
    return drums
