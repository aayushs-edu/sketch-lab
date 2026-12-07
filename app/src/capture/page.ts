// Find the sheet of paper in a photo, correct perspective, even out lighting.
// A line-for-line port of feasibility/flatten.py (find_page, warp_page, normalize_lighting), so the app
// runs the same preprocessing that the reported parsing numbers were measured on.
import type { Mat } from "@techstark/opencv-js";
import type { Point } from "../scene";
import { loadCv, type Cv } from "./cv";

export type Quad = [Point, Point, Point, Point]; // TL, TR, BR, BL in photo pixels

const LONG_SIDE = 1600; // flattened page size (px, long side)
const BORDER_TRIM = 0.01; // trim page edge so its shadow is not read as ink
// Photos are kept at full size up to a 12 MP phone's 4032 px: page finding is sensitive to how the photo was
// resized (downscaling desk test photos to 2400 px first moved the found corners by up to 8% on some), and the
// Python pipeline that was measured used full-size photos.
const MAX_PHOTO = 4096;

export async function loadPhoto(file: File | Blob): Promise<ImageData> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); // honor EXIF rotation
  } catch {
    const heic = /hei[cf]/i.test(file.type) || ("name" in file && /\.hei[cf]$/i.test(file.name));
    throw new Error(heic ? "This browser can't open HEIC photos; export as JPEG or use Safari." : "Could not read that file as an image.");
  }
  const s = Math.min(1, MAX_PHOTO / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return ctx.getImageData(0, 0, c.width, c.height);
}

// Mats are wasm memory, not garbage collected: everything made inside `fn` is freed on the way out
function scoped<T>(fn: (keep: <M extends { delete(): void }>(m: M) => M) => T): T {
  const made: { delete(): void }[] = [];
  try {
    return fn((m) => (made.push(m), m));
  } finally {
    for (const m of made) m.delete();
  }
}

const bgrOf = (cv: Cv, img: ImageData, keep: <M extends { delete(): void }>(m: M) => M) => {
  const rgba = keep(cv.matFromImageData(img));
  const bgr = keep(new cv.Mat());
  cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR); // OpenCV in Python reads photos as BGR; keep its channel math
  return bgr;
};

// Return corners as top-left, top-right, bottom-right, bottom-left.
function orderCorners(pts: Point[]): Quad {
  const argBy = (f: (p: Point) => number, best: (a: number, b: number) => boolean) => {
    let k = 0;
    pts.forEach((p, i) => best(f(p), f(pts[k])) && (k = i)); // first index wins ties, like np.argmin
    return pts[k];
  };
  const sum = (p: Point) => p[0] + p[1];
  const diff = (p: Point) => p[1] - p[0];
  const lt = (a: number, b: number) => a < b;
  const gt = (a: number, b: number) => a > b;
  return [argBy(sum, lt), argBy(diff, lt), argBy(sum, gt), argBy(diff, gt)];
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Sheet-of-paper shape: sides between letter/A4 aspect and a moderate perspective squash.
function plausiblePage(quad: Point[]) {
  const [tl, tr, br, bl] = orderCorners(quad);
  const w = (dist(tr, tl) + dist(br, bl)) / 2;
  const h = (dist(bl, tl) + dist(br, tr)) / 2;
  const r = Math.min(w, h) / Math.max(w, h);
  return r >= 0.55 && r <= 0.95;
}

// A real sheet sits on a surface that looks less like paper (darker, or tinted like wood): the band just
// outside the outline must score lower on `paper` (a paper-likeness map) than the inside. Rectangles formed
// by lines drawn on the page fail this test.
function paperInsideOnly(cv: Cv, approx: Mat, paper: Mat) {
  return scoped((keep) => {
    const h = paper.rows, w = paper.cols;
    const inside = keep(cv.Mat.zeros(h, w, cv.CV_8U));
    const pts = keep(new cv.MatVector());
    pts.push_back(approx);
    cv.fillPoly(inside, pts, new cv.Scalar(255));
    const k = Math.max(5, Math.trunc(0.03 * Math.max(h, w)));
    const grown = keep(new cv.Mat());
    cv.dilate(inside, grown, keep(cv.Mat.ones(k, k, cv.CV_8U)));
    const inn = inside.data, out = grown.data, p = paper.data;
    let ringN = 0, ringSum = 0, inN = 0, inSum = 0;
    for (let i = 0; i < inn.length; i++) {
      if (inn[i]) (inN++, (inSum += p[i]));
      else if (out[i]) (ringN++, (ringSum += p[i]));
    }
    if (ringN < 0.01 * h * w) return false; // outline touches the frame edge on all sides
    return ringSum / ringN < 0.75 * (inSum / inN);
  });
}

// All four corners clear of the photo border. A quad built from a shadow edge or a drawn line plus the frame
// border has corners on the border; a photographed sheet with desk around it does not.
function insideFrame(quad: Point[], h: number, w: number, margin = 0.005) {
  return quad.every(([x, y]) => x > margin * w && x < (1 - margin) * w && y > margin * h && y < (1 - margin) * h);
}

const pointsOf = (m: Mat): Point[] => Array.from({ length: m.rows }, (_, i) => [m.data32S[2 * i], m.data32S[2 * i + 1]]);

function quadFromContours(cv: Cv, contours: InstanceType<Cv["MatVector"]>, minArea: number, gray: Mat, paper: Mat): Point[] | null {
  return scoped((keep) => {
    // rank by hull area: an outline with a small gap has almost no contour area of its own
    const hulls: { hull: Mat; area: number }[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const hull = keep(new cv.Mat());
      cv.convexHull(keep(contours.get(i)), hull, false, true);
      hulls.push({ hull, area: cv.contourArea(hull) });
    }
    hulls.sort((a, b) => b.area - a.area); // stable, like Python's sorted
    for (const { hull, area } of hulls.slice(0, 10)) {
      if (area < minArea) break;
      const peri = cv.arcLength(hull, true);
      for (const eps of [0.02, 0.03, 0.05]) {
        const approx = keep(new cv.Mat());
        cv.approxPolyDP(hull, approx, eps * peri, true);
        if (approx.rows !== 4) continue;
        const quad = pointsOf(approx);
        if (insideFrame(quad, gray.rows, gray.cols) && plausiblePage(quad) && paperInsideOnly(cv, approx, paper)) return quad;
      }
    }
    return null;
  });
}

// The 4 page corners in photo pixels, or null if no page outline is found.
export async function detectPage(photo: ImageData): Promise<Quad | null> {
  const cv = await loadCv();
  return scoped((keep) => {
    const img = bgrOf(cv, photo, keep);
    const scale = 800 / Math.max(img.rows, img.cols);
    const small = keep(new cv.Mat());
    cv.resize(img, small, new cv.Size(0, 0), scale, scale, cv.INTER_AREA);
    const gray0 = keep(new cv.Mat());
    cv.cvtColor(small, gray0, cv.COLOR_BGR2GRAY);
    const gray = keep(new cv.Mat());
    cv.GaussianBlur(gray0, gray, new cv.Size(5, 5), 0);
    // paper-likeness: bright and colorless; desks are darker or tinted
    const soft = keep(new cv.Mat());
    cv.GaussianBlur(small, soft, new cv.Size(0, 0), 2);
    const hsvSoft = keep(new cv.Mat());
    cv.cvtColor(soft, hsvSoft, cv.COLOR_BGR2HSV);
    const paper = keep(new cv.Mat(small.rows, small.cols, cv.CV_8U));
    for (let i = 0, d = hsvSoft.data; i < paper.data.length; i++)
      paper.data[i] = Math.trunc(Math.min(255, Math.max(0, d[3 * i + 2] - 1.5 * d[3 * i + 1])));
    // a sheet visible in full takes up a sizable part of the frame (about a third in a webcam shot)
    const minArea = 0.15 * small.rows * small.cols;

    // 1) edge outline of the sheet; heavy blur suppresses desk texture, closing bridges gaps in the edge.
    // Also search the saturation channel: on a light wood desk the paper differs more in color than in
    // brightness (paper is neutral, wood is tinted).
    const hsv = keep(new cv.Mat());
    cv.cvtColor(small, hsv, cv.COLOR_BGR2HSV);
    const chans = keep(new cv.MatVector());
    cv.split(hsv, chans);
    const sat = keep(chans.get(1));
    const edges = keep(cv.Mat.zeros(small.rows, small.cols, cv.CV_8U));
    for (const ch of [gray, sat]) {
      const blur = keep(new cv.Mat());
      cv.GaussianBlur(ch, blur, new cv.Size(0, 0), 3);
      const e = keep(new cv.Mat());
      cv.Canny(blur, e, 25, 75);
      cv.bitwise_or(edges, e, edges);
    }
    const closed = keep(new cv.Mat());
    cv.morphologyEx(edges, closed, cv.MORPH_CLOSE, keep(cv.Mat.ones(7, 7, cv.CV_8U)));
    const outline = (bin: Mat) => {
      const contours = keep(new cv.MatVector());
      cv.findContours(bin, contours, keep(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      return quadFromContours(cv, contours, minArea, gray, paper);
    };
    let quad = outline(closed);
    if (!quad) {
      // 2) paper region: bright and colorless, versus a darker or tinted desk
      const bright = keep(new cv.Mat());
      cv.threshold(paper, bright, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
      const opened = keep(new cv.Mat());
      cv.morphologyEx(bright, opened, cv.MORPH_OPEN, keep(cv.Mat.ones(5, 5, cv.CV_8U)));
      const filled = keep(new cv.Mat());
      cv.morphologyEx(opened, filled, cv.MORPH_CLOSE, keep(cv.Mat.ones(15, 15, cv.CV_8U)));
      quad = outline(filled);
    }
    if (!quad) return null;
    return orderCorners(quad).map(([x, y]) => [x / scale, y / scale]) as Quad;
  });
}

// Python's round(): halves go to the even neighbor
const roundHalfEven = (v: number) => (Math.abs(v % 1) === 0.5 ? 2 * Math.round(v / 2) : Math.round(v));

// Flat color page (perspective corrected, or just resized when no page was found) and its lighting-normalized
// gray version, as the app's samples store them (flat.jpg, norm.png).
export async function flattenPage(photo: ImageData, quad: Quad | null): Promise<{ flat: ImageData; norm: ImageData }> {
  const cv = await loadCv();
  return scoped((keep) => {
    const img = bgrOf(cv, photo, keep);
    let flat: Mat;
    if (quad) {
      const [tl, tr, br, bl] = quad;
      const wpx = Math.max(dist(tr, tl), dist(br, bl));
      const hpx = Math.max(dist(bl, tl), dist(br, tr));
      const s = LONG_SIDE / Math.max(wpx, hpx);
      const W = roundHalfEven(wpx * s), H = roundHalfEven(hpx * s);
      const src = keep(cv.matFromArray(4, 1, cv.CV_32FC2, quad.flat()));
      const dst = keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W - 1, 0, W - 1, H - 1, 0, H - 1]));
      const M = keep(cv.getPerspectiveTransform(src, dst));
      const warped = keep(new cv.Mat());
      cv.warpPerspective(img, warped, M, new cv.Size(W, H), cv.INTER_CUBIC, cv.BORDER_CONSTANT, new cv.Scalar());
      const m = Math.trunc(BORDER_TRIM * Math.max(W, H));
      flat = keep(warped.roi(new cv.Rect(m, m, W - 2 * m, H - 2 * m)).clone());
    } else {
      const s = LONG_SIDE / Math.max(img.rows, img.cols);
      flat = keep(new cv.Mat());
      cv.resize(img, flat, new cv.Size(0, 0), s, s, cv.INTER_AREA);
    }
    const norm = normalizeLighting(cv, flat, keep);
    const toImage = (m: Mat, code: number) => {
      const rgba = keep(new cv.Mat());
      cv.cvtColor(m, rgba, code);
      return new ImageData(new Uint8ClampedArray(rgba.data), rgba.cols, rgba.rows);
    };
    return { flat: toImage(flat, cv.COLOR_BGR2RGBA), norm: toImage(norm, cv.COLOR_GRAY2RGBA) };
  });
}

// Divide out the paper's shading so the page is ~255 everywhere and strokes stay dark.
// Each channel is normalized against the paper separately, then the brightest is kept: graphite is dark in every
// channel, while the blue rules and red margin of notebook paper match the paper in at least one channel, so
// they fade out.
function normalizeLighting(cv: Cv, bgr: Mat, keep: <M extends { delete(): void }>(m: M) => M): Mat {
  const kernel = keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(25, 25)));
  const chans = keep(new cv.MatVector());
  cv.split(bgr, chans);
  let out: Mat | null = null;
  for (let i = 0; i < chans.size(); i++) {
    const c = keep(chans.get(i));
    const closed = keep(new cv.Mat());
    cv.morphologyEx(c, closed, cv.MORPH_CLOSE, kernel);
    const paper = keep(new cv.Mat());
    cv.GaussianBlur(closed, paper, new cv.Size(0, 0), 15);
    const n = keep(new cv.Mat());
    cv.divide(c, paper, n, 255);
    if (out) cv.max(out, n, out);
    else out = n;
  }
  return out!;
}
