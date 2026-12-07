"""Local ground-truth labeling tool.  python labeler_server.py [--data data]  ->  http://127.0.0.1:8765

Serves the flattened images and saves labels straight into <data>/labels/<stem>.json.
"""
import argparse
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from common import DEFAULT_DATA, Layout
from vocab import CONNECTION_KINDS, SHAPE_TYPES

HERE = Path(__file__).resolve().parent
STEM = re.compile(r"^[A-Za-z0-9_.-]+$")


def make_handler(L):
    class H(BaseHTTPRequestHandler):
        def _send(self, code, body, ctype="application/json"):
            data = body if isinstance(body, bytes) else body.encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _stem(self, prefix):
            stem = self.path[len(prefix):]
            return stem if STEM.match(stem) and ".." not in stem else None

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                return self._send(200, (HERE / "labeler.html").read_bytes(), "text/html")
            if self.path == "/api/config":
                return self._send(200, json.dumps({"types": SHAPE_TYPES, "kinds": CONNECTION_KINDS}))
            if self.path == "/api/images":
                items = [{"stem": p.stem, "labeled": (L.labels / f"{p.stem}.json").exists()}
                         for p in L.flat_images()]
                return self._send(200, json.dumps(items))
            if self.path.startswith("/flat/"):
                stem = self._stem("/flat/")
                f = L.flat / f"{stem}.jpg"
                if stem and f.exists():
                    return self._send(200, f.read_bytes(), "image/jpeg")
            if self.path.startswith("/api/labels/"):
                stem = self._stem("/api/labels/")
                f = L.labels / f"{stem}.json"
                if stem and f.exists():
                    return self._send(200, f.read_bytes())
            self._send(404, "{}")

        def do_POST(self):
            stem = self._stem("/api/labels/") if self.path.startswith("/api/labels/") else None
            if not stem:
                return self._send(404, "{}")
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            L.labels.mkdir(parents=True, exist_ok=True)
            (L.labels / f"{stem}.json").write_text(json.dumps(body, indent=2))
            self._send(200, '{"ok": true}')

        def log_message(self, *a):
            pass

    return H


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(DEFAULT_DATA))
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()
    L = Layout(Path(args.data))
    print(f"labeling {L.flat} -> {L.labels}\nopen http://127.0.0.1:{args.port}")
    ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(L)).serve_forever()
