"""Simulated capture conditions for the real sketches.

  python augment.py make     data/flat + data/labels -> data/augmented/photos (+ truth.json)
  python run.py flatten --data data/augmented
  python augment.py labels   maps each label through the known capture transform and the
                             transform flatten actually found -> data/augmented/labels
  python run.py parse --data data/augmented
  python run.py score --data data/augmented --labels '*__desk'   (one variant at a time)

Each variant starts from a real flattened sketch, so drawing style and content are unchanged: this
measures robustness to how the photo is taken, not to who drew it. Report it separately from the
real-photo accuracy.
"""
import argparse
import math

import cv2
import numpy as np

from common import DEFAULT_DATA, Layout, load_json, save_json

VARIANTS = ["desk", "angle", "dim", "shadow", "webcam"]


def desk_texture(h, w, rng):
    base = np.array(rng.choice([(60, 85, 115), (95, 105, 110), (45, 50, 55), (120, 140, 160)]), np.float32)
    grain = cv2.resize(rng.normal(0, 1, (h // 8, w // 64)).astype(np.float32), (w, h))
    grain = cv2.GaussianBlur(grain, (0, 0), 3)
    img = base + 18 * grain[..., None] + rng.normal(0, 4, (h, w, 1))
    return np.clip(img, 0, 255).astype(np.uint8)


def light_gradient(h, w, rng, strength):
    ang = rng.uniform(0, 2 * math.pi)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    t = (xx / w - 0.5) * math.cos(ang) + (yy / h - 0.5) * math.sin(ang)
    return 1 - strength * (t - t.min()) / (t.max() - t.min())


def place_on_desk(page, out_w, out_h, page_frac, jitter, rng):
    """Composite the page onto a desk with a random perspective. Returns photo, H (page -> photo)."""
    ph, pw = page.shape[:2]
    s = page_frac * min(out_w / pw, out_h / ph)
    cw, ch = pw * s, ph * s
    x0, y0 = (out_w - cw) / 2, (out_h - ch) / 2
    rect = np.float32([[x0, y0], [x0 + cw, y0], [x0 + cw, y0 + ch], [x0, y0 + ch]])
    dst = rect + rng.uniform(-jitter, jitter, (4, 2)).astype(np.float32) * np.float32([cw, ch])
    H = cv2.getPerspectiveTransform(np.float32([[0, 0], [pw, 0], [pw, ph], [0, ph]]), dst)
    warped = cv2.warpPerspective(page, H, (out_w, out_h), flags=cv2.INTER_CUBIC)
    mask = cv2.warpPerspective(np.full((ph, pw), 255, np.uint8), H, (out_w, out_h))
    desk = desk_texture(out_h, out_w, rng)
    # soft drop shadow under the page
    shadow = cv2.GaussianBlur(cv2.warpAffine(mask, np.float32([[1, 0, 8], [0, 1, 12]]), (out_w, out_h)), (0, 0), 10)
    desk = (desk * (1 - 0.35 * shadow[..., None] / 255)).astype(np.uint8)
    photo = np.where(mask[..., None] > 0, warped, desk)
    return photo, H


def make_variant(page, name, rng):
    ph, pw = page.shape[:2]
    if name == "desk":
        photo, H = place_on_desk(page, 2000, 2600, 0.78, 0.04, rng)
        photo = photo * light_gradient(*photo.shape[:2], rng, 0.25)[..., None]
    elif name == "angle":
        photo, H = place_on_desk(page, 2000, 2600, 0.8, 0.12, rng)
        photo = photo * light_gradient(*photo.shape[:2], rng, 0.3)[..., None]
    elif name == "dim":
        H = np.eye(3)
        photo = page.astype(np.float32) * 0.42 * light_gradient(ph, pw, rng, 0.35)[..., None]
        photo = photo * np.float32([0.85, 0.95, 1.1]) + rng.normal(0, 6, photo.shape)  # warm tint, sensor noise
    elif name == "shadow":
        H = np.eye(3)
        # a hard-edged shadow (phone or hand) across a random part of the page
        yy, xx = np.mgrid[0:ph, 0:pw].astype(np.float32)
        ang = rng.uniform(0, math.pi)
        d = (xx - rng.uniform(0.3, 0.7) * pw) * math.cos(ang) + (yy - rng.uniform(0.3, 0.7) * ph) * math.sin(ang)
        edge = cv2.GaussianBlur((d > 0).astype(np.float32), (0, 0), 6)
        photo = page.astype(np.float32) * (1 - 0.5 * edge)[..., None]
    elif name == "webcam":
        photo, H = place_on_desk(page, 1280, 720, 0.92, 0.05, rng)
        photo = cv2.GaussianBlur(photo, (0, 0), 1.6).astype(np.float32) + rng.normal(0, 5, photo.shape)
    photo = np.clip(photo, 0, 255).astype(np.uint8)
    if name == "webcam":
        photo = cv2.imdecode(cv2.imencode(".jpg", photo, [cv2.IMWRITE_JPEG_QUALITY, 45])[1], cv2.IMREAD_COLOR)
    return photo, np.asarray(H, np.float64)


def cmd_make(src, dst):
    rng = np.random.default_rng(7)
    dst.photos.mkdir(parents=True, exist_ok=True)
    truth = {}
    for lp in sorted(src.labels.glob("*.json")):
        page = cv2.imread(str(src.flat / f"{lp.stem}.jpg"))
        for v in VARIANTS:
            name = f"{lp.stem}__{v}"
            photo, H = make_variant(page, v, rng)
            cv2.imwrite(str(dst.photos / f"{name}.jpg"), photo, [cv2.IMWRITE_JPEG_QUALITY, 92])
            truth[name] = {"source": lp.stem, "variant": v, "page_to_photo": H.tolist(),
                           "page_size": [page.shape[1], page.shape[0]]}
    save_json(dst.data / "truth.json", truth)
    print(f"wrote {len(truth)} photos to {dst.photos}")


def _map(points, M):
    pts = cv2.perspectiveTransform(np.float64(points).reshape(-1, 1, 2), M)
    return pts.reshape(-1, 2)


def cmd_labels(src, dst):
    truth = load_json(dst.data / "truth.json")
    flog = load_json(dst.flat / "flatten_log.json")
    corner_errs, found = [], 0
    for name, t in truth.items():
        info = flog[f"{name}.jpg"]
        pw, ph = t["page_size"]
        fw, fh = info["size"]
        M = np.array(info["photo_to_flat"]) @ np.array(t["page_to_photo"])  # page px -> flat px
        if t["variant"] in ("desk", "angle", "webcam"):
            true_corners = _map([[0, 0], [pw, 0], [pw, ph], [0, ph]], np.array(t["page_to_photo"]))
            if info["corners"] is not None:
                found += 1
                diag = math.hypot(*info["photo_size"])
                corner_errs.append(100 * np.linalg.norm(np.array(info["corners"]) - true_corners, axis=1).mean() / diag)
        label = load_json(src.labels / f"{t['source']}.json")
        shapes = []
        for s in label["shapes"]:
            x0, y0, x1, y1 = s["bbox"]
            box = _map([[x0 * pw, y0 * ph], [x1 * pw, y0 * ph], [x1 * pw, y1 * ph], [x0 * pw, y1 * ph]], M)
            inc = None
            if s.get("incline"):
                inc = [[x / fw, y / fh] for x, y in _map([[x * pw, y * ph] for x, y in s["incline"]], M)]
            shapes.append({**s, "incline": inc,
                           "bbox": [max(0, box[:, 0].min() / fw), max(0, box[:, 1].min() / fh),
                                    min(1, box[:, 0].max() / fw), min(1, box[:, 1].max() / fh)]})
        save_json(dst.labels / f"{name}.json", {**label, "image": f"{name}.jpg", "image_size": [fw, fh],
                                                 "shapes": shapes,
                                                 "derived_from": f"{t['source']} via simulated '{t['variant']}' capture"})
    n_desk = sum(t["variant"] in ("desk", "angle", "webcam") for t in truth.values())
    summary = {"page_found": f"{found} / {n_desk}",
               "median_corner_err_pct_of_photo_diag": float(np.median(corner_errs)) if corner_errs else None}
    save_json(dst.data / "flatten_check.json", summary)
    print(f"labels written; page outline found on {found}/{n_desk} desk/angle/webcam photos; "
          f"median corner error {summary['median_corner_err_pct_of_photo_diag']}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["make", "labels"])
    ap.add_argument("--src", default=str(DEFAULT_DATA))
    ap.add_argument("--out", default=str(DEFAULT_DATA / "augmented"))
    a = ap.parse_args()
    src, dst = Layout(a.src), Layout(a.out)
    cmd_make(src, dst) if a.command == "make" else cmd_labels(src, dst)
