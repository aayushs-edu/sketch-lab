"""Hybrid parsing: keep the model's shape types, re-measure geometry from the ink with OpenCV.

Each shape falls back to the model's geometry when no confident measurement is found, and records
which method was used in `refine`, so the report can say how often refinement actually applied.
"""
import copy
import math

import cv2
import numpy as np

from common import bbox_norm, bbox_px


def _crop(bbox, w, h, pad_frac=0.25):
    x0, y0, x1, y1 = bbox_px(bbox, w, h)
    pad = pad_frac * max(x1 - x0, y1 - y0) + 10
    cx0, cy0 = int(max(0, x0 - pad)), int(max(0, y0 - pad))
    cx1, cy1 = int(min(w, x1 + pad)), int(min(h, y1 + pad))
    return cx0, cy0, cx1, cy1


def _lines(ink_crop, min_len):
    lines = cv2.HoughLinesP(ink_crop, 1, np.pi / 180, threshold=30,
                            minLineLength=int(min_len), maxLineGap=12)
    out = []
    for x0, y0, x1, y1 in ([] if lines is None else lines.reshape(-1, 4)):
        ang = math.degrees(math.atan2(abs(y1 - y0), abs(x1 - x0)))
        out.append((math.hypot(x1 - x0, y1 - y0), ang, (x0, y0, x1, y1)))
    return out


def _ring_radius(ink, cx, cy, r_lo, r_hi):
    """Radius whose circle around (cx, cy) overlaps the most ink."""
    thick = cv2.dilate(ink, np.ones((3, 3), np.uint8))
    h, w = ink.shape
    th = np.linspace(0, 2 * np.pi, 72, endpoint=False)
    best_r, best_f = None, 0.0
    for rr in np.arange(max(3, r_lo), r_hi + 1, 1.0):
        xs = np.clip((cx + rr * np.cos(th)).astype(int), 0, w - 1)
        ys = np.clip((cy + rr * np.sin(th)).astype(int), 0, h - 1)
        f = (thick[ys, xs] > 0).mean()
        if f > best_f:
            best_r, best_f = rr, f
    return best_r, best_f


def refine_circle(s, norm, ink, w, h):
    x0, y0, x1, y1 = bbox_px(s["bbox"], w, h)
    r = max(4.0, (x1 - x0 + y1 - y0) / 4)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    X0, Y0, X1, Y1 = _crop(s["bbox"], w, h)
    crop = cv2.GaussianBlur(norm[Y0:Y1, X0:X1], (5, 5), 1.5)
    circles = cv2.HoughCircles(crop, cv2.HOUGH_GRADIENT, dp=1.2, minDist=max(4, r / 2),
                               param1=100, param2=18,
                               minRadius=int(0.5 * r), maxRadius=int(1.8 * r) + 1)
    if circles is None:
        return False
    best = min(circles.reshape(-1, circles.shape[-1]),
               key=lambda c: math.hypot(c[0] + X0 - cx, c[1] + Y0 - cy))
    bx, by, br = best[0] + X0, best[1] + Y0, best[2]
    if math.hypot(bx - cx, by - cy) > max(0.8 * r, br):
        return False
    # Hough often locks onto the inner edge of a thick stroke; settle the radius on the ink itself
    rr, frac = _ring_radius(ink, bx, by, 0.7 * br, 1.3 * br)
    if rr is not None and frac >= 0.5:
        br = rr
    s["bbox"] = bbox_norm(bx - br, by - br, bx + br, by + br, w, h)
    return True


def refine_box(s, ink, w, h):
    """Snap each edge of the box to the row/column with the most ink near the model's edge."""
    x0, y0, x1, y1 = [int(v) for v in bbox_px(s["bbox"], w, h)]
    bw, bh = x1 - x0, y1 - y0
    if bw < 6 or bh < 6:
        return False
    px, py = int(0.45 * bw) + 8, int(0.45 * bh) + 8

    def snap(lo, hi, span_lo, span_hi, axis):
        lo, hi = max(0, lo), min(ink.shape[0] if axis == 0 else ink.shape[1], hi)
        if hi <= lo:
            return None
        band = ink[lo:hi, span_lo:span_hi] if axis == 0 else ink[span_lo:span_hi, lo:hi]
        prof = (band > 0).sum(axis=1 if axis == 0 else 0)
        span = span_hi - span_lo
        if prof.max() < 0.35 * span:
            return None
        return lo + int(np.argmax(prof))

    ix0, ix1 = x0 + bw // 10, x1 - bw // 10
    iy0, iy1 = y0 + bh // 10, y1 - bh // 10
    top = snap(y0 - py, y0 + py, ix0, ix1, 0)
    bot = snap(y1 - py, y1 + py, ix0, ix1, 0)
    left = snap(x0 - px, x0 + px, iy0, iy1, 1)
    right = snap(x1 - px, x1 + px, iy0, iy1, 1)
    snapped = [v is not None for v in (top, bot, left, right)]
    if sum(snapped) < 2:
        return False
    nx0, ny0 = left if left is not None else x0, top if top is not None else y0
    nx1, ny1 = right if right is not None else x1, bot if bot is not None else y1
    if nx1 - nx0 < 0.5 * bw or ny1 - ny0 < 0.5 * bh:
        return False
    s["bbox"] = bbox_norm(nx0, ny0, nx1, ny1, w, h)
    return True


def refine_ramp(s, ink, w, h):
    """Find the sloped surface as the longest diagonal Hough line, preferring one near the model's."""
    X0, Y0, X1, Y1 = _crop(s["bbox"], w, h, pad_frac=0.15)
    x0, y0, x1, y1 = bbox_px(s["bbox"], w, h)
    cands = [c for c in _lines(ink[Y0:Y1, X0:X1], 0.4 * math.hypot(x1 - x0, y1 - y0))
             if 8 <= c[1] <= 82]
    if not cands:
        return False
    if s.get("incline"):
        (tx, ty), (bx, by) = s["incline"]
        model_ang = math.degrees(math.atan2(abs(by - ty) * h, abs(bx - tx) * w))
        cands.sort(key=lambda c: -c[0] + 4 * abs(c[1] - model_ang))
    else:
        cands.sort(key=lambda c: -c[0])
    lx0, ly0, lx1, ly1 = cands[0][2]
    p, q = (lx0 + X0, ly0 + Y0), (lx1 + X0, ly1 + Y0)
    top, bottom = (p, q) if p[1] < q[1] else (q, p)
    s["incline"] = [[top[0] / w, top[1] / h], [bottom[0] / w, bottom[1] / h]]
    s["bbox"] = bbox_norm(min(p[0], q[0]), top[1], max(p[0], q[0]), bottom[1], w, h)
    return True


def refine_line(s, ink, w, h, horizontal):
    X0, Y0, X1, Y1 = _crop(s["bbox"], w, h, pad_frac=0.1)
    x0, y0, x1, y1 = bbox_px(s["bbox"], w, h)
    cands = _lines(ink[Y0:Y1, X0:X1], 0.5 * max(x1 - x0, y1 - y0))
    if horizontal:
        cands = [c for c in cands if c[1] < 8]
    if not cands:
        return False
    lx0, ly0, lx1, ly1 = max(cands, key=lambda c: c[0])[2]
    s["bbox"] = bbox_norm(min(lx0, lx1) + X0, min(ly0, ly1) + Y0,
                          max(lx0, lx1) + X0, max(ly0, ly1) + Y0, w, h)
    return True


def refine_blob(s, ink, w, h):
    """Tighten the box to the ink components that sit mostly inside the model's box."""
    X0, Y0, X1, Y1 = _crop(s["bbox"], w, h)
    x0, y0, x1, y1 = bbox_px(s["bbox"], w, h)
    crop = cv2.dilate(ink[Y0:Y1, X0:X1], np.ones((5, 5), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(crop, connectivity=8)
    keep = []
    for i in range(1, n):
        cx, cy, cw, ch, _ = stats[i]
        gx0, gy0, gx1, gy1 = cx + X0, cy + Y0, cx + X0 + cw, cy + Y0 + ch
        ox = max(0, min(gx1, x1) - max(gx0, x0))
        oy = max(0, min(gy1, y1) - max(gy0, y0))
        if ox * oy >= 0.5 * cw * ch:
            keep.append((gx0, gy0, gx1, gy1))
    if not keep:
        return False
    k = np.array(keep)
    s["bbox"] = bbox_norm(k[:, 0].min() + 2, k[:, 1].min() + 2,
                          k[:, 2].max() - 2, k[:, 3].max() - 2, w, h)
    return True


def refine_scene(scene, norm, ink):
    h, w = ink.shape
    out = copy.deepcopy(scene)
    for s in out["shapes"]:
        t = s["type"]
        if t in ("ball", "pulley"):
            ok = refine_circle(s, norm, ink, w, h)
        elif t == "box":
            ok = refine_box(s, ink, w, h)
        elif t == "ramp":
            ok = refine_ramp(s, ink, w, h)
        elif t == "ground":
            ok = refine_line(s, ink, w, h, horizontal=True)
        elif t == "rope":
            ok = refine_line(s, ink, w, h, horizontal=False)
        else:
            ok = refine_blob(s, ink, w, h)
        s["refine"] = "opencv" if ok else "model"
    return out
