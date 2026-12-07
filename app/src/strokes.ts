// Measure drawn geometry from the ink: where a line or circle actually runs and how wide its stroke is.
// The parser gives positions to within a few pixels; deciding which pixels belong to a moving object
// and which to a line it touches needs the real stroke, to within a pixel or two.
import type { Point } from "./scene";

export type Ink = (x: number, y: number) => number; // pencil darkness at a page pixel, 0 = blank paper
export type Segment = [Point, Point];

export interface Line {
  seg: Segment;
  tol: number; // half the drawn stroke's width, px
}

export interface Circle {
  cx: number;
  cy: number;
  r: number; // radius of the drawn stroke's center
  band: [number, number]; // radial offsets from r that the stroke covers (sketchy outlines are wide)
}

const BASE = 25; // darkness of blank paper and faint texture, ignored when measuring
const dark = (ink: Ink, x: number, y: number) => Math.max(0, ink(x, y) - BASE);

const SEARCH = 10; // px a line may move from where the parser put it
const MAX_HALF = 3; // a pencil or pen stroke is at most about this wide on each side of its center

// Slide and tilt a line onto its drawn stroke and find the parallel tracks that are drawn: one for a single stroke,
// two when a ramp is drawn as a strip or a 3D wedge. Returns every track; the first one is the surface,
// the outermost when `out` (the normal pointing away from the solid side) is given.
export function snapLine(seg: Segment, ink: Ink | undefined, out?: Point): Line[] {
  if (!ink) return [{ seg, tol: 4 }];
  let [[ax, ay], [bx, by]] = seg;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let n: Point = [-(by - ay) / len, (bx - ax) / len];
  if (out && n[0] * out[0] + n[1] * out[1] < 0) n = [-n[0], -n[1]];
  const R = SEARCH + 6;
  // darkness along the line shifted by o, with its ends tilted apart by `tilt` px
  const profile = (tilt: number) => {
    const prof: number[] = [];
    for (let o = -R; o <= R; o++) {
      let sum = 0;
      for (let k = 0; k <= 40; k++) {
        const t = 0.1 + 0.8 * (k / 40); // skip the ends, where other strokes join
        const off = o + (t - 0.5) * tilt;
        sum += dark(ink, ax + t * (bx - ax) + off * n[0], ay + t * (by - ay) + off * n[1]);
      }
      prof.push(sum);
    }
    return prof;
  };
  const peakOf = (prof: number[]) => Math.max(...prof.slice(R - SEARCH, R + SEARCH + 1));
  // hand-drawn lines are rarely exactly where, or at exactly the angle, the parser says: pick the tilt
  // whose sharpest track is darkest
  let prof = profile(0);
  let bestTilt = 0;
  for (let tilt = -SEARCH; tilt <= SEARCH; tilt++) {
    const p = profile(tilt);
    if (peakOf(p) > peakOf(prof)) [prof, bestTilt] = [p, tilt];
  }
  [ax, ay, bx, by] = [ax - (bestTilt / 2) * n[0], ay - (bestTilt / 2) * n[1], bx + (bestTilt / 2) * n[0], by + (bestTilt / 2) * n[1]];
  const at = (o: number) => prof[o + R] ?? 0;
  const peak = peakOf(prof);
  if (peak === 0) return [{ seg, tol: 4 }];

  // strong local maxima, strongest first; peaks closer than a stroke's width are passes of the same
  // sketchy stroke, not separate lines
  const peaks: number[] = [];
  for (let o = -SEARCH; o <= SEARCH; o++)
    if (at(o) >= 0.5 * peak && at(o) >= at(o - 1) && at(o) >= at(o + 1)) peaks.push(o);
  peaks.sort((p, q) => at(q) - at(p));
  const kept: number[] = [];
  for (const o of peaks) if (kept.every((k) => Math.abs(k - o) > 2 * MAX_HALF)) kept.push(o);
  if (out) kept.sort((p, q) => q - p); // outermost first

  const tracks: Line[] = [];
  for (const o of kept) {
    // the stroke's extent: fall-off to a third of the peak, stopping at a dip (a second line nearby)
    let lo = o, hi = o;
    while (lo > -R && o - lo < MAX_HALF && at(lo - 1) > 0.35 * at(o) && at(lo - 1) <= at(lo)) lo--;
    while (hi < R && hi - o < MAX_HALF && at(hi + 1) > 0.35 * at(o) && at(hi + 1) <= at(hi)) hi++;
    const c = (lo + hi) / 2;
    const seg: Segment = [[ax + c * n[0], ay + c * n[1]], [bx + c * n[0], by + c * n[1]]];
    tracks.push({ seg, tol: (hi - lo) / 2 + 1 });
  }
  return tracks.length ? tracks : [{ seg, tol: 4 }];
}

const ANGLES = 90;

// Fit the drawn circle near where the parser put a ball: center within 8 px, radius within 25%.
// `avoid` masks out pixels of lines the ball touches, so they do not pull the fit.
export function fitCircle(ink: Ink | undefined, cx: number, cy: number, r: number, avoid: (x: number, y: number) => boolean): Circle {
  const fallback: Circle = { cx, cy, r, band: [-(0.2 * r + 4), 0.2 * r + 4] };
  if (!ink) return fallback;
  const cos = Array.from({ length: ANGLES }, (_, k) => Math.cos((2 * Math.PI * k) / ANGLES));
  const sin = Array.from({ length: ANGLES }, (_, k) => Math.sin((2 * Math.PI * k) / ANGLES));
  const ringMean = (x: number, y: number, rr: number) => {
    let sum = 0, used = 0;
    for (let k = 0; k < ANGLES; k++) {
      const px = x + rr * cos[k];
      const py = y + rr * sin[k];
      if (avoid(px, py)) continue;
      sum += dark(ink, px, py);
      used++;
    }
    return used > ANGLES / 3 ? sum / used : 0;
  };
  let best = { cx, cy, r, s: -1 };
  // coarse grid, then refine around the best
  for (const [step, span, rSpan] of [[2, 8, 0.25 * r], [0.5, 2, 2]] as const) {
    const c0 = best.s < 0 ? { cx, cy, r } : best;
    for (let dx = -span; dx <= span; dx += step)
      for (let dy = -span; dy <= span; dy += step)
        for (let dr = -rSpan; dr <= rSpan; dr += step) {
          const s = ringMean(c0.cx + dx, c0.cy + dy, c0.r + dr);
          if (s > best.s) best = { cx: c0.cx + dx, cy: c0.cy + dy, r: c0.r + dr, s };
        }
  }
  if (best.s <= 0) return fallback;

  // how wide the outline is: radial offsets whose darkness stays above a fifth of the peak, bridging
  // short gaps so a doubled sketchy outline counts as one
  const prof = new Map<number, number>();
  for (let d = -14; d <= 14; d++) prof.set(d, ringMean(best.cx, best.cy, best.r + d));
  const thr = 0.2 * Math.max(...prof.values());
  let lo = 0, hi = 0;
  for (let d = -1; d >= -14 && d >= lo - 3; d--) if (prof.get(d)! > thr) lo = d;
  for (let d = 1; d <= 14 && d <= hi + 3; d++) if (prof.get(d)! > thr) hi = d;
  return { cx: best.cx, cy: best.cy, r: best.r, band: [lo - 1.5, hi + 1.5] };
}

export function distToSegment(x: number, y: number, [[ax, ay], [bx, by]]: Segment) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

export const lineAt = (lines: Line[], x: number, y: number, extra = 0) =>
  lines.find((l) => distToSegment(x, y, l.seg) < l.tol + extra);

export const onLine = (lines: Line[], x: number, y: number, extra = 0) => lineAt(lines, x, y, extra) !== undefined;
