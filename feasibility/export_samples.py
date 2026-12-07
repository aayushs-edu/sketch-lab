"""Copy pipeline output for chosen sketches into the app as preloaded samples.

  python export_samples.py test_4404 dev_4391

Each sample is the flattened page, its lighting-normalized version, and the cached model-only parse:
real pipeline output, nothing edited by hand.
"""
import shutil
import sys

from common import DEFAULT_DATA, DEFAULT_MODEL, Layout, load_json, save_json

APP_SAMPLES = DEFAULT_DATA.parent.parent / "app" / "public" / "samples"

if __name__ == "__main__":
    lay = Layout(DEFAULT_DATA)
    for stem in sys.argv[1:]:
        out = APP_SAMPLES / stem
        out.mkdir(parents=True, exist_ok=True)
        shutil.copy(lay.flat / f"{stem}.jpg", out / "flat.jpg")
        shutil.copy(lay.flat / f"{stem}.norm.png", out / "norm.png")
        scene = load_json(lay.preds / DEFAULT_MODEL / "model" / f"{stem}.json")
        save_json(out / "scene.json", scene)
        print(f"{stem} -> {out}")
