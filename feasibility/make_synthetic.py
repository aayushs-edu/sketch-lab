"""Generate a synthetic 'phone photo' of a pencil sketch plus its label, for smoke-testing the pipeline.

Not a substitute for real sketches: strokes are cleaner and lighting is kinder than real photos.
Writes data/smoke/photos/smoke_01.jpg and data/smoke/labels/smoke_01.json.
"""
import math
import random

import cv2
import numpy as np

from common import DEFAULT_DATA, Layout, save_json

PW, PH = 1100, 850  # landscape page


def wobbly(img, pts, rng, closed=False):
    pts = list(pts) + ([pts[0]] if closed else [])
    dense = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = max(2, int(math.hypot(x1 - x0, y1 - y0) / 12))
        for i in range(n):
            t = i / n
            dense.append((x0 + (x1 - x0) * t + rng.gauss(0, 1.2), y0 + (y1 - y0) * t + rng.gauss(0, 1.2)))
    dense.append(pts[-1])
    shade = rng.randint(70, 110)
    cv2.polylines(img, [np.int32(dense)], False, (shade, shade, shade + 5), 3, cv2.LINE_AA)


def circle_pts(cx, cy, r, n=40):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n))
            for i in range(n)]


def main():
    rng = random.Random(1)
    page = np.full((PH, PW, 3), 245, np.uint8)
    page = cv2.add(page, np.random.default_rng(1).integers(0, 8, page.shape, dtype=np.uint8))
    shapes, N = [], lambda x, y: (x / PW, y / PH)

    def add(id_, type_, x0, y0, x1, y1, incline=None):
        shapes.append({"id": id_, "type": type_, "bbox": [*N(x0, y0), *N(x1, y1)],
                       "confidence": 1, "incline": incline, "annotation": None})

    wobbly(page, [(60, 740), (1040, 740)], rng)
    add("ground1", "ground", 60, 737, 1040, 743)

    top, bot = (100, 380), (620, 740)
    wobbly(page, [top, (100, 740), bot], rng, closed=True)
    add("ramp1", "ramp", 100, 380, 620, 740, [list(N(*top)), list(N(*bot))])

    ang = math.atan2(bot[1] - top[1], bot[0] - top[0])
    r = 45
    px, py = top[0] + 0.25 * (bot[0] - top[0]), top[1] + 0.25 * (bot[1] - top[1])
    cx, cy = px + r * math.sin(ang), py - r * math.cos(ang)
    wobbly(page, circle_pts(cx, cy, r), rng, closed=True)
    add("ball1", "ball", cx - r, cy - r, cx + r, cy + r)

    wobbly(page, [(700, 640), (820, 640), (820, 740), (700, 740)], rng, closed=True)
    add("box1", "box", 700, 640, 820, 740)

    wobbly(page, [(850, 80), (1030, 80)], rng)
    for x in range(860, 1030, 25):
        wobbly(page, [(x, 80), (x + 15, 60)], rng)
    add("anchor1", "anchor", 850, 60, 1045, 82)

    bx, by, br = 980, 330, 35
    wobbly(page, [(940, 80), (bx - 0.16 * br * 2, by - br + 2)], rng)
    add("rope1", "rope", 940, 80, bx - 0.32 * br, by - br)
    wobbly(page, circle_pts(bx, by, br), rng, closed=True)
    add("ball2", "ball", bx - br, by - br, bx + br, by + br)

    connections = [{"from": "rope1", "to": "anchor1", "kind": "rope"},
                   {"from": "rope1", "to": "ball2", "kind": "rope"}]

    # place the page on a darker "desk" with perspective and uneven light
    BW, BH = 2000, 1500
    desk = np.full((BH, BW, 3), (70, 95, 120), np.uint8)
    desk = cv2.add(desk, np.random.default_rng(2).integers(0, 20, desk.shape, dtype=np.uint8))
    dst = np.float32([[330, 260], [1700, 330], [1640, 1290], [380, 1220]])
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [PW, 0], [PW, PH], [0, PH]]), dst)
    warped = cv2.warpPerspective(page, M, (BW, BH))
    mask = cv2.warpPerspective(np.full((PH, PW), 255, np.uint8), M, (BW, BH))
    photo = np.where(mask[..., None] > 0, warped, desk)
    yy, xx = np.mgrid[0:BH, 0:BW]
    light = 0.75 + 0.25 * (xx / BW)
    photo = np.clip(photo * light[..., None], 0, 255).astype(np.uint8)

    L = Layout(DEFAULT_DATA / "smoke")
    L.photos.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(L.photos / "smoke_01.jpg"), photo)
    # the label lives in flattened-page coordinates; flatten trims a 1% border, so it is approximate
    save_json(L.labels / "smoke_01.json", {"image": "smoke_01.jpg", "image_size": [PW, PH],
                                            "shapes": shapes, "connections": connections})
    print(f"wrote {L.photos / 'smoke_01.jpg'}")


if __name__ == "__main__":
    main()
