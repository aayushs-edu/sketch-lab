// Cut a moving object's pencil strokes out of the page so the drawing itself can move.
//
// Which pixels: strokes are grown outward from their clearly dark parts through lighter connected
// pencil, but not along notebook rules, so faint sketching comes along while rules and writing showing
// through from the back of the page stay behind. Opacity comes from how dark each pixel is on the
// lighting-normalized page, so the sprite keeps the pencil's own grain and soft edges. The hole left
// on the page is filled from nearby clean paper, leaving a faint imprint.
//
// Static lines (ramp surfaces, ground) stay on the page. Where a moving object's outline runs along one
// (a ball resting on a ramp, a box's bottom edge on the ground line) the shared pixels go with the
// object, and the line is redrawn through the gap from its own pixels on either side.

import type { Point } from "./scene";
import { distToSegment, lineAt, onLine, type Line } from "./strokes";

export interface Region {
  shapeId: string;
  kind: "disc" | "rect" | "strip"; // strip: a rope or spring, the band within r of the segment `seg`
  cx: number; // drawn center, page px
  cy: number;
  r: number; // disc radius
  ring: number; // radius of the drawn circle (discs only)
  band: [number, number]; // radial offsets from `ring` that the drawn outline covers
  w: number; // rect size
  h: number;
  seg?: [Point, Point]; // strips only; (cx, cy) is its first end
}

export interface Sprite {
  shapeId: string;
  canvas: HTMLCanvasElement;
  cx: number; // drawn center inside the sprite canvas
  cy: number;
}

const INK = 120; // at or below which a pixel is fully opaque graphite
const CORE = 165; // clearly pencil: strokes are grown from pixels this dark
const FAINT = 30; // a stroke may grow through pixels at least this much darker than the paper
const NEAR = 2; // px of soft edge kept around a stroke
const RULE_SPAN = 60; // a row that stays dark this far outside an object is a notebook rule
const RULE_SLOPE = 0.08; // rules on a flattened page tilt at most this much (about 4.5 degrees)
const RULE_MARGIN = 20; // on a rule's row, pencil must be this much darker than the rule
export const RECT_PAD = 5; // a box's cut region extends this far past its drawn outline
const IMPRINT = 0.1; // fraction of the stroke left on the page after it peels off

const HALO = 2; // phone photos are sharpened: a bright halo this wide hugs every stroke
const REACH = 40; // furthest a hole pixel looks for clean paper
const LINE_REACH = 250; // furthest a gap in a static line looks along the line for its own pixels

// Redraw a static line through a gap: copy from the same line just beyond the gap on either side, at
// the same distance from its center, so the line keeps its own width and pencil texture.
function lineFill(flat: ImageData, line: Line, gx: number, gy: number, moved: Uint8Array): number[] | null {
  const W = flat.width;
  const H = flat.height;
  const [[ax, ay], [bx, by]] = line.seg;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const find = (sign: number) => {
    for (let s = 1; s <= LINE_REACH; s++) {
      const qx = Math.round(gx + (sign * s * (bx - ax)) / len);
      const qy = Math.round(gy + (sign * s * (by - ay)) / len);
      if (qx < 0 || qy < 0 || qx >= W || qy >= H) return null;
      if (!moved[qy * W + qx]) return { s, p: (qy * W + qx) * 4 };
    }
    return null;
  };
  const f = find(1);
  const g = find(-1);
  if (!f && !g) return null;
  if (!f || !g) {
    const p = (f ?? g)!.p;
    return [flat.data[p], flat.data[p + 1], flat.data[p + 2]];
  }
  const wf = g.s / (f.s + g.s); // nearer side weighs more
  return [0, 1, 2].map((c) => flat.data[f.p + c] * wf + flat.data[g.p + c] * (1 - wf));
}

// Paper under a hole: interpolate between the nearest clean pixels on the same row, or on the same
// column when the hole is narrower that way (a horizontal stroke). Following rows keeps notebook rules
// continuous and keeps some of the paper's grain, which a blurred average loses.
function paperFill(flat: ImageData, b: { x0: number; y0: number; w: number; h: number }, hole: Uint8Array, dirty: Uint8Array) {
  const W = flat.width;
  const H = flat.height;
  const fill = new Float32Array(b.w * b.h * 3);
  const ok = (gx: number, gy: number) => gx >= 0 && gy >= 0 && gx < W && gy < H && !dirty[gy * W + gx];
  const find = (gx: number, gy: number, dx: number, dy: number) => {
    for (let d = 1; d <= REACH; d++) if (ok(gx + d * dx, gy + d * dy)) return d;
    return -1;
  };
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      const i = y * b.w + x;
      if (!hole[i]) continue;
      const gx = b.x0 + x;
      const gy = b.y0 + y;
      const l = find(gx, gy, -1, 0), r = find(gx, gy, 1, 0), u = find(gx, gy, 0, -1), d = find(gx, gy, 0, 1);
      const hSpan = l > 0 && r > 0 ? l + r : Infinity;
      const vSpan = u > 0 && d > 0 ? u + d : Infinity;
      let a: number, c: number, wa: number;
      if (hSpan < Infinity && hSpan <= 1.5 * vSpan) {
        // prefer rows: notebook rules run horizontally
        a = (gy * W + gx - l) * 4; c = (gy * W + gx + r) * 4; wa = r / hSpan;
      } else if (vSpan < Infinity) {
        a = ((gy - u) * W + gx) * 4; c = ((gy + d) * W + gx) * 4; wa = d / vSpan;
      } else {
        // a corner: only one side is open, so copy the nearest clean pixel
        const opts = ([[l, -1, 0], [r, 1, 0], [u, 0, -1], [d, 0, 1]] as const).filter(([k]) => k > 0);
        const [k, dx, dy] = opts.length ? opts.reduce((m, o) => (o[0] < m[0] ? o : m)) : [0, 0, 0];
        a = c = ((gy + k * dy) * W + gx + k * dx) * 4; wa = 1;
      }
      for (let k = 0; k < 3; k++) fill[i * 3 + k] = flat.data[a + k] * wa + flat.data[c + k] * (1 - wa);
    }
  return fill;
}

function median(values: number[]) {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : 240;
}

function regionBounds(r: Region, W: number, H: number) {
  if (r.kind === "strip") {
    const [[ax, ay], [bx, by]] = r.seg!;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r.r));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r.r));
    const x1 = Math.min(W, Math.ceil(Math.max(ax, bx) + r.r));
    const y1 = Math.min(H, Math.ceil(Math.max(ay, by) + r.r));
    return { x0, y0, w: x1 - x0, h: y1 - y0 };
  }
  const hw = r.kind === "disc" ? r.r : r.w / 2;
  const hh = r.kind === "disc" ? r.r : r.h / 2;
  const x0 = Math.max(0, Math.floor(r.cx - hw));
  const y0 = Math.max(0, Math.floor(r.cy - hh));
  const x1 = Math.min(W, Math.ceil(r.cx + hw));
  const y1 = Math.min(H, Math.ceil(r.cy + hh));
  return { x0, y0, w: x1 - x0, h: y1 - y0 };
}

// square max filter of a 0/1 mask, separable
function dilate(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let d = -k; d <= k && !m; d++) {
        const xx = x + d;
        if (xx >= 0 && xx < w) m = mask[y * w + xx];
      }
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let d = -k; d <= k && !m; d++) {
        const yy = y + d;
        if (yy >= 0 && yy < h) m = tmp[yy * w + x];
      }
      out[y * w + x] = m;
    }
  return out;
}

interface Cut {
  reg: Region;
  b: { x0: number; y0: number; w: number; h: number };
  inRegion: Uint8Array;
  alpha: Float32Array; // sprite opacity
  erase: Float32Array; // how much of the page pixel to replace with paper
}

function cutRegion(norm: ImageData, reg: Region, statics: Line[]): Cut {
  const W = norm.width;
  const H = norm.height;
  const b = regionBounds(reg, W, H);
  const n = b.w * b.h;
  const v = (gx: number, gy: number) => norm.data[(gy * W + gx) * 4];

  // which pixels may belong to this object at all
  const inRegion = new Uint8Array(n);
  const allowed = new Uint8Array(n);
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      const i = y * b.w + x;
      const px = b.x0 + x + 0.5;
      const py = b.y0 + y + 0.5;
      if (reg.kind === "disc" && (px - reg.cx) ** 2 + (py - reg.cy) ** 2 > reg.r ** 2) continue;
      if (reg.kind === "strip" && distToSegment(px, py, reg.seg!) > reg.r) continue;
      inRegion[i] = 1;
      const onStatic = onLine(statics, px, py);
      const d = Math.hypot(px - reg.cx, py - reg.cy) - reg.ring;
      const onOutline =
        reg.kind === "strip"
          ? false
          : reg.kind === "rect"
          ? Math.abs(px - reg.cx) <= reg.w / 2 - RECT_PAD + 1 && Math.abs(py - reg.cy) <= reg.h / 2 - RECT_PAD + 1
          : d >= reg.band[0] && d <= reg.band[1];
      // a static line crossing the object is not part of it, except where it is also its outline
      allowed[i] = onStatic && !onOutline ? 0 : 1;
    }

  // blank paper does not normalize to exactly 255; measure its level here (most of a region is paper)
  const vals: number[] = [];
  for (let i = 0; i < n; i++) if (inRegion[i]) vals.push(v(b.x0 + (i % b.w), b.y0 + Math.floor(i / b.w)));
  const paperLevel = median(vals);
  const clear = paperLevel - 8; // lighter than this is paper texture
  const faint = paperLevel - FAINT;

  // notebook rules: nearly level lines that stay dark on both sides beyond the object. On a rule's
  // path only pixels clearly darker than the rule itself (measured outside the object) count as pencil.
  const ruleLevel = new Float32Array(n).fill(Infinity); // no rule: no limit
  const xl = b.x0 - RULE_SPAN; // where traced rules start
  const sampleSide = (y0: number, slope: number, xa: number, xb: number) => {
    const darks: number[] = [];
    let total = 0;
    for (let gx = Math.max(0, xa); gx < Math.min(W, xb); gx++) {
      const gy = Math.round(y0 + slope * (gx - xl));
      if (gy < 1 || gy >= H - 1 || onLine(statics, gx + 0.5, gy + 0.5)) continue; // ground lines are not rules
      total++;
      const m = Math.min(v(gx, gy - 1), v(gx, gy), v(gx, gy + 1));
      if (m < faint) darks.push(m);
    }
    return total >= RULE_SPAN / 2 ? { frac: darks.length / total, level: median(darks) } : null;
  };
  for (let y0 = b.y0 - RULE_SPAN * RULE_SLOPE; y0 < b.y0 + b.h + RULE_SPAN * RULE_SLOPE; y0++) {
    let best: { slope: number; frac: number; level: number } | null = null;
    for (let slope = -RULE_SLOPE; slope <= RULE_SLOPE + 1e-9; slope += 0.005) {
      const sides = [sampleSide(y0, slope, xl, b.x0), sampleSide(y0, slope, b.x0 + b.w, b.x0 + b.w + RULE_SPAN)];
      if (sides.some((x) => !x || x.frac < 0.6)) continue;
      const frac = Math.min(sides[0]!.frac, sides[1]!.frac);
      if (!best || frac > best.frac) best = { slope, frac, level: Math.min(sides[0]!.level, sides[1]!.level) };
    }
    if (!best) continue;
    for (let x = 0; x < b.w; x++) {
      const yc = Math.round(y0 + best.slope * (b.x0 + x - xl)) - b.y0;
      for (let dy = -2; dy <= 2; dy++) {
        const y = yc + dy;
        if (y >= 0 && y < b.h) ruleLevel[y * b.w + x] = Math.min(ruleLevel[y * b.w + x], best.level);
      }
    }
  }
  const isPencil = (x: number, y: number, limit: number) => {
    const val = v(b.x0 + x, b.y0 + y);
    return val < limit && val < ruleLevel[y * b.w + x] - RULE_MARGIN;
  };

  // grow strokes from clearly dark seeds through fainter connected pencil
  const ink = new Uint8Array(n);
  const queue: number[] = [];
  for (let i = 0; i < n; i++)
    if (allowed[i] && isPencil(i % b.w, Math.floor(i / b.w), CORE)) {
      ink[i] = 1;
      queue.push(i);
    }
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % b.w;
    const y = (i - x) / b.w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= b.w || yy >= b.h) continue;
        const j = yy * b.w + xx;
        if (ink[j] || !allowed[j] || !isPencil(xx, yy, faint)) continue;
        ink[j] = 1;
        queue.push(j);
      }
  }

  const soft = dilate(ink, b.w, b.h, NEAR);
  const alpha = new Float32Array(n);
  const erase = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // soft edge around strokes, but not onto a rule touching them
    if (!soft[i] || !allowed[i] || (!ink[i] && !isPencil(i % b.w, Math.floor(i / b.w), 256))) continue;
    alpha[i] = Math.min(1, Math.max(0, (clear - v(b.x0 + (i % b.w), b.y0 + Math.floor(i / b.w))) / (clear - INK)));
    erase[i] = alpha[i];
  }
  return { reg, b, inRegion, alpha, erase };
}

export function cutSprites(flat: ImageData, norm: ImageData, regions: Region[], statics: Line[]) {
  const W = flat.width;
  const H = flat.height;
  const cuts = regions.map((r) => cutRegion(norm, r, statics));
  // where regions overlap (a spring's end inside its box's cut), a pixel goes with the first object only
  const claimed = new Uint8Array(W * H);
  for (const { b, alpha, erase } of cuts)
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] <= 0) continue;
      const g = (b.y0 + Math.floor(i / b.w)) * W + b.x0 + (i % b.w);
      if (claimed[g]) alpha[i] = erase[i] = 0;
      else claimed[g] = 1;
    }

  // never fill from pencil: clearly dark pixels anywhere, every cut stroke, and their sharpening halo
  const pencil = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) pencil[i] = norm.data[i * 4] < CORE ? 1 : 0;
  for (const { b, alpha } of cuts)
    for (let i = 0; i < alpha.length; i++)
      if (alpha[i] > 0) pencil[(b.y0 + Math.floor(i / b.w)) * W + b.x0 + (i % b.w)] = 1;
  const dirty = dilate(pencil, W, H, NEAR + HALO);

  // holes: the moving strokes plus their halo
  const moved = new Uint8Array(W * H);
  const holes = cuts.map(({ b, inRegion, erase }) => {
    const n = b.w * b.h;
    const strokes = new Uint8Array(n);
    for (let i = 0; i < n; i++) strokes[i] = erase[i] > 0 ? 1 : 0;
    const hole = dilate(strokes, b.w, b.h, HALO);
    for (let i = 0; i < n; i++) {
      hole[i] &= inRegion[i];
      if (hole[i]) moved[(b.y0 + Math.floor(i / b.w)) * W + b.x0 + (i % b.w)] = 1;
    }
    return hole;
  });

  const bgData = new ImageData(new Uint8ClampedArray(flat.data), W, H);
  const sprites: Sprite[] = [];
  cuts.forEach(({ reg, b, alpha, erase }, k) => {
    const n = b.w * b.h;
    const hole = holes[k];
    const fill = paperFill(flat, b, hole, dirty);

    const canvas = document.createElement("canvas");
    canvas.width = b.w;
    canvas.height = b.h;
    const ctx = canvas.getContext("2d")!;
    const out = ctx.createImageData(b.w, b.h);
    for (let i = 0; i < n; i++) {
      const gx = b.x0 + (i % b.w);
      const gy = b.y0 + Math.floor(i / b.w);
      const p = (gy * W + gx) * 4;
      if (alpha[i] > 0) {
        for (let c = 0; c < 3; c++) out.data[i * 4 + c] = flat.data[p + c];
        out.data[i * 4 + 3] = Math.round(alpha[i] * 255);
      }
      if (!hole[i]) continue;
      const line = lineAt(statics, gx + 0.5, gy + 0.5);
      const under = (line && lineFill(flat, line, gx, gy, moved)) ?? [fill[i * 3], fill[i * 3 + 1], fill[i * 3 + 2]];
      const keep = IMPRINT * erase[i]; // a faint imprint where the stroke itself was
      for (let c = 0; c < 3; c++) bgData.data[p + c] = under[c] + (flat.data[p + c] - under[c]) * keep;
    }
    ctx.putImageData(out, 0, 0);
    sprites.push({ shapeId: reg.shapeId, canvas, cx: reg.cx - b.x0, cy: reg.cy - b.y0 });
  });

  const background = document.createElement("canvas");
  background.width = W;
  background.height = H;
  background.getContext("2d")!.putImageData(bgData, 0, 0);
  return { sprites, background };
}
