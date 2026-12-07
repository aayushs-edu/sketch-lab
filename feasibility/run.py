"""Sketch-parsing feasibility test.

  python run.py flatten                 photos/ -> flat/ (page found, perspective fixed, ink mask)
  python run.py parse [--model M]       flat/ -> preds/<model>/{model,hybrid}/  (Gemini + OpenCV)
  python run.py score [--model M]       preds vs labels/ -> results/<model>/report.md + overlays
  python run.py all                     all three
  python run.py list-models             models your GEMINI_API_KEY can call

Add --data data/smoke to run on the synthetic smoke-test set instead of the real sketches.
"""
import argparse
import random
import re
import sys
from pathlib import Path

import cv2

from common import DEFAULT_DATA, DEFAULT_MODEL, Layout, load_json, save_json
from flatten import flatten_file
from refine import refine_scene
from score import aggregate, draw_overlay, score_sketch

PHOTO_EXTS = {".jpg", ".jpeg", ".png", ".heic", ".heif"}
FAKE_MODEL = "fake-jittered-labels"


def slug(model):
    return re.sub(r"[^A-Za-z0-9._-]+", "_", model)


def cmd_flatten(L):
    photos = sorted(p for p in L.photos.iterdir() if p.suffix.lower() in PHOTO_EXTS)
    if not photos:
        sys.exit(f"no photos in {L.photos}")
    log = {}
    for p in photos:
        info = flatten_file(p, L.flat)
        log[p.name] = info
        print(f"{p.name}: {'page found' if info['page_found'] else 'NO PAGE OUTLINE, used full frame'}"
              f" -> {info['size'][0]}x{info['size'][1]}")
    save_json(L.flat / "flatten_log.json", log)


def fake_parse(label, rng):
    """Smoke-test stand-in for Gemini: ground truth with jittered boxes. Never report these numbers."""
    scene = {"image_size": label["image_size"], "connections": label["connections"],
             "meta": {"model": FAKE_MODEL, "latency_s": None}}
    shapes = []
    for s in label["shapes"]:
        b = [min(1, max(0, v + rng.gauss(0, 0.015))) for v in s["bbox"]]
        shapes.append({**s, "bbox": [min(b[0], b[2]), min(b[1], b[3]), max(b[0], b[2]),
                                     max(b[1], b[3])],
                       "incline": None if not s.get("incline") else
                       [[x + rng.gauss(0, 0.015), y + rng.gauss(0, 0.015)] for x, y in s["incline"]]})
    scene["shapes"] = shapes
    return scene


def cmd_parse(L, model, workers=1):
    from concurrent.futures import ThreadPoolExecutor
    from parse_llm import parse_image
    out = L.preds / slug(model)
    rng = random.Random(0)
    images = L.flat_images()
    if not images:
        sys.exit(f"no flattened images in {L.flat}; run `flatten` first")

    def one(img_path):
        stem = img_path.stem
        norm = cv2.imread(str(L.flat / f"{stem}.norm.png"), cv2.IMREAD_GRAYSCALE)
        ink = cv2.imread(str(L.flat / f"{stem}.ink.png"), cv2.IMREAD_GRAYSCALE)
        size = [ink.shape[1], ink.shape[0]]
        if model == FAKE_MODEL:
            scene = fake_parse(load_json(L.labels / f"{stem}.json"), rng)
        else:
            scene = parse_image(img_path, size, model, out / "raw")
        hybrid = refine_scene(scene, norm, ink)
        save_json(out / "model" / f"{stem}.json", scene)
        save_json(out / "hybrid" / f"{stem}.json", hybrid)
        n_ref = sum(s["refine"] == "opencv" for s in hybrid["shapes"])
        lat = scene["meta"].get("latency_s")
        print(f"{stem}: {len(scene['shapes'])} shapes, {n_ref} refined by OpenCV"
              + (f", {lat}s{' (cached)' if scene['meta'].get('cached') else ''}" if lat else ""), flush=True)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(one, images))


def fmt(v, kind):
    if v is None:
        return "n/a"
    formats = {"pct": lambda: f"{100 * v:.0f}%", "err": lambda: f"{v:.1f}%",
               "deg": lambda: f"{v:.1f}°", "f2": lambda: f"{v:.2f}", "s": lambda: f"{v:.1f}s"}
    return formats[kind]() if kind in formats else str(v)


def cmd_score(L, model, labels_glob="*"):
    pred_dir = L.preds / slug(model)
    res_dir = L.results / slug(model) / (labels_glob.replace("*", "").strip("_-.") or "all")
    labels = sorted(L.labels.glob(f"{labels_glob}.json"))
    if not labels:
        sys.exit(f"no ground-truth labels in {L.labels}; label the flat/ images first")
    per_method, per_sketch = {}, []
    for method in ("model", "hybrid"):
        scores = []
        for lp in labels:
            pp = pred_dir / method / lp.name
            if not pp.exists():
                print(f"  skip {lp.stem}: no {method} prediction")
                continue
            s = score_sketch(load_json(lp), load_json(pp))
            s["sketch"] = lp.stem
            scores.append(s)
        per_method[method] = aggregate(scores)
        if method == "model":
            per_sketch = scores
        else:
            hyb = {s["sketch"]: s for s in scores}
    for lp in labels:
        if (pred_dir / "model" / lp.name).exists():
            flat = cv2.imread(str(L.flat / f"{lp.stem}.jpg"))
            ov = draw_overlay(flat, {"gt": load_json(lp),
                                     "model": load_json(pred_dir / "model" / lp.name),
                                     "hybrid": load_json(pred_dir / "hybrid" / lp.name)})
            (res_dir / "overlays").mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(res_dir / "overlays" / f"{lp.stem}.jpg"), ov)
    save_json(res_dir / "results.json", {"model": model, "methods": per_method,
                                         "sketches": per_sketch})
    report = render_report(model, per_method, per_sketch, hyb, labels_glob)
    (res_dir / "report.md").write_text(report)
    print(report)
    print(f"\nwrote {res_dir / 'report.md'} and overlays/ (green = truth, red = model, orange = hybrid)")


def render_report(model, M, per_sketch, hyb, labels_glob):
    a, b = M["model"], M["hybrid"]
    resolved = {s["meta"].get("resolved_model") for s in per_sketch} - {None}
    lines = [f"# Sketch parsing feasibility: `{model}`", ""]
    if model == FAKE_MODEL:
        lines += ["> **SMOKE TEST ONLY.** Predictions are jittered ground truth, not model output.",
                  "> These numbers say nothing about parsing accuracy.", ""]
    if resolved:
        lines += [f"Resolved model version: {', '.join(sorted(resolved))}", ""]
    lines += [f"{a['sketches']} sketches matching `{labels_glob}`, {a['shapes']} hand-labeled shapes.", "",
              "| Metric | Model only | Model + OpenCV |", "| --- | --- | --- |"]
    for label, key, kind in [
        ("Shapes found (recall)", "recall", "pct"),
        ("Predicted shapes that are real (precision)", "precision", "pct"),
        ("Shape-type accuracy (of all labeled shapes)", "type_acc", "pct"),
        ("Median center error (% of page diagonal)", "median_center_err_pct", "err"),
        ("Mean center error (% of page diagonal)", "mean_center_err_pct", "err"),
        ("Mean box IoU of found shapes", "mean_iou", "f2"),
        ("Median ramp angle error", "median_ramp_angle_err_deg", "deg"),
        ("Connections recovered", "connection_recall", "pct"),
        ("Sketches needing no correction", "perfect_sketches", None),
        ("Shapes where OpenCV geometry was used", "opencv_refined_frac", "pct"),
        ("Median model latency", "median_latency_s", "s"),
    ]:
        av, bv = a[key], b[key]
        if key == "perfect_sketches":
            av, bv = f"{av} / {a['sketches']}", f"{bv} / {b['sketches']}"
        lines.append(f"| {label} | {fmt(av, kind)} | {fmt(bv, kind)} |")

    lines += ["", "## By shape type (model + OpenCV)", "",
              "| Type | Labeled | Found | Type correct | Median center error |",
              "| --- | --- | --- | --- | --- |"]
    for t, v in b["per_type"].items():
        lines.append(f"| {t} | {v['n']} | {fmt(v['recall'], 'pct')} | {fmt(v['type_acc'], 'pct')} | "
                     f"{fmt(v['median_center_err_pct'], 'err')} |")
    if b["confusion"]:
        lines += ["", "Type confusions (truth -> predicted): "
                  + ", ".join(f"{k} ×{v}" for k, v in sorted(b["confusion"].items()))]

    lines += ["", "## Per sketch", "",
              "| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |",
              "| --- | --- | --- | --- | --- | --- |"]
    for s in per_sketch:
        h = hyb.get(s["sketch"], s)
        errs = sum(1 for r in s["rows"] if r["matched"] and not r["type_ok"])
        med = lambda sc: aggregate([sc])["median_center_err_pct"]
        lines.append(f"| {s['sketch']} | {s['n_gt']} | {s['n_pred']} | {s['n_matched']} | {errs} | "
                     f"{fmt(med(s), 'err')} / {fmt(med(h), 'err')} |")
    return "\n".join(lines) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["flatten", "parse", "score", "all", "list-models"])
    ap.add_argument("--data", default=str(DEFAULT_DATA))
    ap.add_argument("--model", default=DEFAULT_MODEL,
                    help=f"Gemini model id (default {DEFAULT_MODEL}; or env GEMINI_MODEL). "
                         f"'{FAKE_MODEL}' runs the smoke test without an API call.")
    ap.add_argument("--workers", type=int, default=1, help="parallel Gemini calls for parse")
    ap.add_argument("--labels", default="*",
                    help="score only labels matching this glob, e.g. 'test_*' (held-out set)")
    args = ap.parse_args()
    L = Layout(Path(args.data))
    if args.command == "list-models":
        from parse_llm import list_models
        list_models()
        return
    if args.command in ("flatten", "all"):
        cmd_flatten(L)
    if args.command in ("parse", "all"):
        cmd_parse(L, args.model, args.workers)
    if args.command in ("score", "all"):
        cmd_score(L, args.model, args.labels)


if __name__ == "__main__":
    main()
