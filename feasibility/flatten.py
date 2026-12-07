"""Find the sheet of paper in a photo, correct perspective, even out lighting, extract ink."""
import subprocess
import tempfile
from pathlib import Path

import cv2
import numpy as np

LONG_SIDE = 1600      # flattened page size (px, long side)
BORDER_TRIM = 0.01    # trim page edge so its shadow is not read as ink


def read_photo(path):
    path = Path(path)
    if path.suffix.lower() in (".heic", ".heif"):
        # iPhone photos: OpenCV cannot decode HEIC, macOS `sips` can.
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / (path.stem + ".jpg")
            subprocess.run(["sips", "-s", "format", "jpeg", str(path), "--out", str(out)],
                           check=True, capture_output=True)
            return cv2.imread(str(out))
    img = cv2.imread(str(path))
    if img is None:
        raise ValueError(f"could not read image {path}")
    return img


def order_corners(pts):
    """Return corners as top-left, top-right, bottom-right, bottom-left."""
    pts = pts.reshape(4, 2).astype(np.float32)
    s = pts.sum(1)
    d = np.diff(pts, axis=1).ravel()  # y - x
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]],
                    np.float32)


def _plausible_page(quad):
    """Sheet-of-paper shape: sides between letter/A4 aspect and a moderate perspective squash."""
    tl, tr, br, bl = order_corners(quad)
    w = (np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2
    h = (np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2
    return 0.55 <= min(w, h) / max(w, h) <= 0.95


def _paper_inside_only(quad, gray):
    """A real sheet sits on a surface that looks less like paper (darker, or tinted like wood): the
    band just outside the outline must score lower on `gray` (a paper-likeness map) than the inside.
    Rectangles formed by lines drawn on the page fail this test."""
    h, w = gray.shape
    inside = np.zeros((h, w), np.uint8)
    cv2.fillPoly(inside, [quad.reshape(-1, 2).astype(np.int32)], 255)
    k = max(5, int(0.03 * max(h, w)))
    ring = cv2.dilate(inside, np.ones((k, k), np.uint8)) & ~inside
    if (ring > 0).sum() < 0.01 * h * w:  # outline touches the frame edge on all sides
        return False
    return gray[ring > 0].mean() < 0.75 * gray[inside > 0].mean()


def _inside_frame(quad, shape, margin=0.005):
    """All four corners clear of the photo border. A quad built from a shadow edge or a drawn line
    plus the frame border has corners on the border; a photographed sheet with desk around it does not."""
    h, w = shape
    pts = quad.reshape(-1, 2)
    return bool(((pts[:, 0] > margin * w) & (pts[:, 0] < (1 - margin) * w) &
                 (pts[:, 1] > margin * h) & (pts[:, 1] < (1 - margin) * h)).all())


def _quad_from_contours(contours, min_area, gray, paperness):
    # rank by hull area: an outline with a small gap has almost no contour area of its own
    hulls = sorted((cv2.convexHull(c) for c in contours), key=cv2.contourArea, reverse=True)
    for hull in hulls[:10]:
        if cv2.contourArea(hull) < min_area:
            break
        peri = cv2.arcLength(hull, True)
        for eps in (0.02, 0.03, 0.05):
            approx = cv2.approxPolyDP(hull, eps * peri, True)
            if (len(approx) == 4 and _inside_frame(approx, gray.shape) and _plausible_page(approx)
                    and _paper_inside_only(approx, paperness)):
                return approx
    return None


def find_page(img):
    """Return the 4 page corners in image pixels, or None if no page outline is found."""
    h, w = img.shape[:2]
    scale = 800 / max(h, w)
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    # paper-likeness: bright and colorless; desks are darker or tinted
    hsv = cv2.cvtColor(cv2.GaussianBlur(small, (0, 0), 2), cv2.COLOR_BGR2HSV).astype(np.float32)
    paperness = np.clip(hsv[..., 2] - 1.5 * hsv[..., 1], 0, 255).astype(np.uint8)
    # a sheet visible in full takes up a sizable part of the frame (about a third in a webcam shot)
    min_area = 0.15 * small.shape[0] * small.shape[1]

    # 1) edge outline of the sheet; heavy blur suppresses desk texture, closing bridges gaps in the edge
    # also search the saturation channel: on a light wood desk the paper differs more in color than
    # in brightness (paper is neutral, wood is tinted)
    sat = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)[..., 1]
    edges = np.zeros_like(gray)
    for ch in (gray, sat):
        edges |= cv2.Canny(cv2.GaussianBlur(ch, (0, 0), 3), 25, 75)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    quad = _quad_from_contours(contours, min_area, gray, paperness)
    if quad is None:
        # 2) paper region: bright and colorless, versus a darker or tinted desk
        _, bright = cv2.threshold(paperness, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        bright = cv2.morphologyEx(bright, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
        bright = cv2.morphologyEx(bright, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
        contours, _ = cv2.findContours(bright, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        quad = _quad_from_contours(contours, min_area, gray, paperness)
    if quad is None:
        return None
    return order_corners(quad) / scale


def warp_page(img, corners):
    """Returns (flat page, 3x3 matrix mapping photo pixels to flat-page pixels)."""
    tl, tr, br, bl = corners
    wpx = max(np.linalg.norm(tr - tl), np.linalg.norm(br - bl))
    hpx = max(np.linalg.norm(bl - tl), np.linalg.norm(br - tr))
    s = LONG_SIDE / max(wpx, hpx)
    W, H = int(round(wpx * s)), int(round(hpx * s))
    dst = np.float32([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]])
    M = cv2.getPerspectiveTransform(corners, dst)
    out = cv2.warpPerspective(img, M, (W, H), flags=cv2.INTER_CUBIC)
    m = int(BORDER_TRIM * max(W, H))
    trim = np.array([[1, 0, -m], [0, 1, -m], [0, 0, 1]], np.float64)
    return out[m:H - m, m:W - m], trim @ M


def normalize_lighting(bgr):
    """Divide out the paper's shading so the page is ~255 everywhere and strokes stay dark.

    Each channel is normalized against the paper separately, then the brightest is kept: graphite is
    dark in every channel, while the blue rules and red margin of notebook paper match the paper in at
    least one channel, so they fade out.
    """
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
    channels = []
    for c in cv2.split(bgr):
        paper = cv2.GaussianBlur(cv2.morphologyEx(c, cv2.MORPH_CLOSE, kernel), (0, 0), 15)
        channels.append(cv2.divide(c, paper, scale=255))
    return np.max(channels, axis=0)


def ink_mask(norm, block=31, c=15, dark_max=160, min_speck=25):
    """Pencil strokes as a 0/255 mask.

    The adaptive threshold also catches notebook rules and half-erased sketches, which bottom out
    around 160-220 after normalization, while drawn graphite reaches 60-140. Keep only pixels within
    2 px of a pixel darker than `dark_max`.
    """
    ink = cv2.adaptiveThreshold(norm, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                cv2.THRESH_BINARY_INV, block, c)
    ink[cv2.erode(norm, np.ones((5, 5), np.uint8)) >= dark_max] = 0
    n, lab, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    keep = stats[:, cv2.CC_STAT_AREA] >= min_speck
    keep[0] = False
    return np.where(keep[lab], 255, 0).astype(np.uint8)


def flatten_file(src, out_dir):
    """Write <stem>.jpg (flat color page), <stem>.norm.png and <stem>.ink.png. Returns info dict."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    img = read_photo(src)
    corners = find_page(img)
    if corners is not None:
        flat, M = warp_page(img, corners)
    else:
        s = LONG_SIDE / max(img.shape[:2])
        flat = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        M = np.diag([flat.shape[1] / img.shape[1], flat.shape[0] / img.shape[0], 1.0])
    norm = normalize_lighting(flat)
    stem = Path(src).stem
    cv2.imwrite(str(out_dir / f"{stem}.jpg"), flat, [cv2.IMWRITE_JPEG_QUALITY, 92])
    cv2.imwrite(str(out_dir / f"{stem}.norm.png"), norm)
    cv2.imwrite(str(out_dir / f"{stem}.ink.png"), ink_mask(norm))
    return {"image": f"{stem}.jpg", "page_found": corners is not None,
            "size": [flat.shape[1], flat.shape[0]], "photo_size": [img.shape[1], img.shape[0]],
            "corners": None if corners is None else corners.tolist(),
            "photo_to_flat": M.tolist()}
