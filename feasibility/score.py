"""Score predicted scenes against hand-labeled ground truth.

Matching ignores type (greedy by box IoU), so a misread type counts as a type error,
not a missed shape. Thin shapes (ropes, ground lines) are padded to a minimum size before IoU.
"""
import math
from collections import defaultdict

import cv2

from common import bbox_px
from vocab import SHAPE_TYPES

MIN_IOU = 0.1
MIN_BOX_FRAC = 0.03  # pad boxes to at least 3% of the page diagonal before IoU


def _padded(b, min_size):
    x0, y0, x1, y1 = b
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    hw, hh = max((x1 - x0) / 2, min_size / 2), max((y1 - y0) / 2, min_size / 2)
    return cx - hw, cy - hh, cx + hw, cy + hh


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def ramp_angle(shape, w, h):
    if not shape.get("incline"):
        return None
    (tx, ty), (bx, by) = shape["incline"]
    return math.degrees(math.atan2(abs(by - ty) * h, abs(bx - tx) * w))


def match(gt, pred, w, h):
    diag = math.hypot(w, h)
    g_boxes = [_padded(bbox_px(s["bbox"], w, h), MIN_BOX_FRAC * diag) for s in gt]
    p_boxes = [_padded(bbox_px(s["bbox"], w, h), MIN_BOX_FRAC * diag) for s in pred]
    pairs = sorted(((iou(g, p), i, j) for i, g in enumerate(g_boxes) for j, p in enumerate(p_boxes)),
                   reverse=True)
    m, used = {}, set()
    for v, i, j in pairs:
        if v < MIN_IOU:
            break
        if i not in m and j not in used:
            m[i] = j
            used.add(j)
    return m


def score_sketch(gt_scene, pred_scene):
    w, h = gt_scene["image_size"]
    diag = math.hypot(w, h)
    gt, pred = gt_scene["shapes"], pred_scene["shapes"]
    m = match(gt, pred, w, h)
    rows = []
    for i, g in enumerate(gt):
        row = {"gt_id": g["id"], "gt_type": g["type"], "matched": i in m}
        if i in m:
            p = pred[m[i]]
            gb, pb = bbox_px(g["bbox"], w, h), bbox_px(p["bbox"], w, h)
            gc = ((gb[0] + gb[2]) / 2, (gb[1] + gb[3]) / 2)
            pc = ((pb[0] + pb[2]) / 2, (pb[1] + pb[3]) / 2)
            row.update({
                "pred_id": p["id"], "pred_type": p["type"], "type_ok": p["type"] == g["type"],
                "center_err_pct": 100 * math.dist(gc, pc) / diag,
                "iou": iou(_padded(gb, MIN_BOX_FRAC * diag), _padded(pb, MIN_BOX_FRAC * diag)),
                "refine": p.get("refine"),
            })
            ga, pa = ramp_angle(g, w, h), ramp_angle(p, w, h)
            if g["type"] == "ramp" and ga is not None and pa is not None:
                row["angle_err_deg"] = abs(ga - pa)
        rows.append(row)

    id_map = {gt[i]["id"]: pred[j]["id"] for i, j in m.items()}
    pred_conns = {(frozenset((c["from"], c["to"])), c["kind"]) for c in pred_scene["connections"]}
    conn_hits = sum(
        1 for c in gt_scene["connections"]
        if c["from"] in id_map and c["to"] in id_map
        and (frozenset((id_map[c["from"]], id_map[c["to"]])), c["kind"]) in pred_conns)

    all_ok = (len(m) == len(gt) == len(pred) and all(r.get("type_ok") for r in rows))
    return {"rows": rows, "n_gt": len(gt), "n_pred": len(pred), "n_matched": len(m),
            "n_conn": len(gt_scene["connections"]), "conn_hits": conn_hits,
            "perfect": all_ok, "meta": pred_scene.get("meta", {})}


def _median(xs):
    xs = sorted(xs)
    if not xs:
        return None
    n = len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def aggregate(sketch_scores):
    rows = [r for s in sketch_scores for r in s["rows"]]
    matched = [r for r in rows if r["matched"]]
    n_gt = sum(s["n_gt"] for s in sketch_scores)
    n_pred = sum(s["n_pred"] for s in sketch_scores)
    n_conn = sum(s["n_conn"] for s in sketch_scores)
    latencies = [s["meta"]["latency_s"] for s in sketch_scores
                 if s["meta"].get("latency_s") is not None]
    refined = [r for r in matched if r.get("refine")]
    per_type = {}
    for t in SHAPE_TYPES:
        tr = [r for r in rows if r["gt_type"] == t]
        if tr:
            per_type[t] = {"n": len(tr),
                           "recall": sum(r["matched"] for r in tr) / len(tr),
                           "type_acc": sum(bool(r.get("type_ok")) for r in tr) / len(tr),
                           "median_center_err_pct": _median(
                               [r["center_err_pct"] for r in tr if r["matched"]])}
    confusion = defaultdict(int)
    for r in matched:
        if not r["type_ok"]:
            confusion[f'{r["gt_type"]} -> {r["pred_type"]}'] += 1
    return {
        "sketches": len(sketch_scores),
        "shapes": n_gt,
        "recall": len(matched) / n_gt if n_gt else None,
        "precision": len(matched) / n_pred if n_pred else None,
        "type_acc": sum(r["type_ok"] for r in matched) / n_gt if n_gt else None,
        "median_center_err_pct": _median([r["center_err_pct"] for r in matched]),
        "mean_center_err_pct": (sum(r["center_err_pct"] for r in matched) / len(matched)
                                if matched else None),
        "mean_iou": sum(r["iou"] for r in matched) / len(matched) if matched else None,
        "median_ramp_angle_err_deg": _median([r["angle_err_deg"] for r in matched
                                              if "angle_err_deg" in r]),
        "connection_recall": (sum(s["conn_hits"] for s in sketch_scores) / n_conn
                              if n_conn else None),
        "perfect_sketches": sum(s["perfect"] for s in sketch_scores),
        "opencv_refined_frac": (sum(r["refine"] == "opencv" for r in refined) / len(refined)
                                if refined else None),
        "median_latency_s": _median(latencies),
        "per_type": per_type,
        "confusion": dict(confusion),
    }


COLORS = {"gt": (60, 170, 60), "model": (40, 40, 220), "hybrid": (220, 120, 30)}


def draw_overlay(flat_bgr, scenes):
    """scenes: dict name -> scene; draws each in its own color with type labels."""
    img = flat_bgr.copy()
    h, w = img.shape[:2]
    for name, scene in scenes.items():
        color = COLORS.get(name, (0, 0, 0))
        for s in scene["shapes"]:
            x0, y0, x1, y1 = [int(v) for v in bbox_px(s["bbox"], w, h)]
            cv2.rectangle(img, (x0, y0), (x1, y1), color, 2)
            cv2.putText(img, f'{name}:{s["type"]}', (x0, max(12, y0 - 4)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1, cv2.LINE_AA)
            if s.get("incline"):
                (tx, ty), (bx, by) = s["incline"]
                cv2.line(img, (int(tx * w), int(ty * h)), (int(bx * w), int(by * h)), color, 2)
    return img
