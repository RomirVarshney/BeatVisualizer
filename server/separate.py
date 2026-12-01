"""Local drum-stem server. Nothing is sent off this machine.

First launch downloads the htdemucs weights (about 80MB) into the PyTorch cache.
"""

from __future__ import annotations

import json
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parent))

from drums import load_model, separate_drums, status

HOST = "127.0.0.1"
PORT = 8787
MAX_BYTES = 80 * 1024 * 1024

_load_error: str | None = None


def _boot() -> None:
    global _load_error
    try:
        print("Loading Demucs. The first run downloads the drum model.", flush=True)
        load_model()
    except Exception as exc:  # noqa: BLE001 - reported over /health
        _load_error = str(exc)
        traceback.print_exc()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, code: int, body: bytes, content_type: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Filename")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?", 1)[0] != "/health":
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        payload = status()
        payload["error"] = _load_error
        body = json.dumps(payload).encode()
        self._send(200, body, "application/json")

    def do_POST(self) -> None:  # noqa: N802
        if self.path.split("?", 1)[0] != "/separate":
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > MAX_BYTES:
            self._send(400, b"Audio must be between 1 byte and 80MB.", "text/plain; charset=utf-8")
            return
        if not status()["ready"]:
            message = _load_error or "The drum model is still loading."
            self._send(503, message.encode(), "text/plain; charset=utf-8")
            return
        data = self.rfile.read(length)
        filename = unquote(self.headers.get("X-Filename", "audio.wav"))
        try:
            print(f"separating {filename} ({length / 1e6:.1f}MB)", flush=True)
            wav = separate_drums(data, filename)
        except Exception as exc:
            traceback.print_exc()
            self._send(500, str(exc).encode(), "text/plain; charset=utf-8")
            return
        print(f"separated {filename} -> {len(wav) / 1e6:.1f}MB wav", flush=True)
        self._send(200, wav, "audio/wav")

    def log_message(self, fmt: str, *args) -> None:
        if self.path.split("?", 1)[0] == "/health":
            return
        print("%s - %s" % (self.address_string(), fmt % args), flush=True)


def main() -> None:
    threading.Thread(target=_boot, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"drum stem server on http://{HOST}:{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
