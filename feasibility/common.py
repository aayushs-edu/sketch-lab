import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_DATA = ROOT / "data"

# Load KEY=value lines from feasibility/.env (git-ignored) without overriding the real environment.
_env = ROOT / ".env"
if _env.exists():
    for _line in _env.read_text().splitlines():
        if "=" in _line and not _line.lstrip().startswith("#"):
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip())

# pinned so reported numbers are reproducible; newest Flash available on 2026-11-28
DEFAULT_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")


class Layout:
    """Folder layout of one dataset (real sketches in data/, smoke test in data/smoke/)."""

    def __init__(self, data_dir):
        self.data = Path(data_dir)
        self.photos = self.data / "photos"   # raw phone photos (input)
        self.flat = self.data / "flat"       # flattened page + ink mask
        self.labels = self.data / "labels"   # hand-labeled ground truth, made on flat/ images
        self.preds = self.data / "preds"     # per-model predictions
        self.results = self.data / "results"

    def flat_images(self):
        return sorted(p for p in self.flat.glob("*.jpg"))


def load_json(path):
    return json.loads(Path(path).read_text())


def save_json(path, obj):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    # numpy scalars (from OpenCV measurements) -> plain Python numbers
    path.write_text(json.dumps(obj, indent=2, default=lambda o: o.item()))


def bbox_px(bbox, w, h):
    return [bbox[0] * w, bbox[1] * h, bbox[2] * w, bbox[3] * h]


def bbox_norm(x0, y0, x1, y1, w, h):
    return [max(0.0, x0 / w), max(0.0, y0 / h), min(1.0, x1 / w), min(1.0, y1 / h)]
