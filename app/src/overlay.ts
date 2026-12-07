// Physics-demo annotations drawn over the running sketch: forces, velocity and setup labels.
//
// Everything shown is measured from the simulation, not taken from a formula. Each moving body's velocity and
// acceleration come from a fit to its recent positions, and the total contact force on it is m*a - m*g:
// - resting on a drawn surface only: split along the surface into the normal force N and friction f;
// - also leaning on other moving bodies: friction is the one the simulation applied, and the remaining forces of
//   all touching bodies are solved together as normal forces that only push, each contact equal and opposite on
//   its two bodies (Newton's third law; a stack cannot be split one body at a time);
// - while a collision is inside the fit window it cannot be separated, so N shows the weight-bearing part.
// A collision itself is shown as impulse (change in momentum along the contact normal, N*s), per touching pair and
// equal and opposite on its two bodies; a peak collision force from a rigid-body engine reflects its stiffness,
// not physics.
import Matter from "matter-js";
import { G, PX_PER_M, supportNormal, type Applied, type Mover, type World } from "./physics";

const FORCE_TO_N = 1e6 / PX_PER_M; // Matter force (mass * px/ms^2) to newtons
const BASE_DELTA = 1000 / 60; // Matter reports velocities per this many ms

const WINDOW = 0.1; // s of history behind each velocity/acceleration estimate
const HOLD = 0.12; // s after touching another moving body during which a is not a clean surface measurement
const HIT = 0.05; // s at the start of a contact that count as the collision; after that it is a lasting contact
const NEW_HIT = 0.15; // s apart for two contacts to count as separate collisions
const IMPULSE_SHOW = 0.8; // s an impulse arrow stays up after the collision, fading
const MIN_FRACTION = 0.06; // forces under this fraction of the body's weight are not drawn
const VEL_PX = 14; // page px per m/s
const MAX_ARROW = 150; // page px

export const COLORS = {
  gravity: "#2563eb",
  normal: "#15803d",
  friction: "#ea580c",
  velocity: "#9333ea",
  impulse: "#dc2626",
  tension: "#0e7490",
  spring: "#0e7490",
  push: "#be185d",
};

export type ArrowKind = keyof typeof COLORS;

type Vec = { x: number; y: number };
const add = (a: Vec, b: Vec) => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec, b: Vec) => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Vec, k: number) => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const len = (a: Vec) => Math.hypot(a.x, a.y);
const ZERO: Vec = { x: 0, y: 0 };

interface Probe {
  mover: Mover;
  kg: number; // mass used for forces: the written mass, or the body's own (area-based) mass when none is written
  hist: { t: number; x: number; y: number }[]; // s, m (y down)
  v: Vec; // m/s
  normal: Vec | null; // from the drawn surface, N
  friction: Vec | null;
  pushes: Vec[]; // normal forces from other moving bodies in lasting contact, N
  applied: Partial<Record<Applied["kind"], Vec>>; // rope tension, spring force and Sketch Lab's push, N
  lastTouch: number; // s, last substep it touched another moving body
  hitStart: number; // s, start of its most recent contact with another moving body
  raw: Vec; // m/s, Matter's velocity after the last substep
  tension: Vec; // smoothed rope tension, N
}

// one contact between two moving bodies, from first touch until they have been apart for NEW_HIT
interface Hit {
  a: Probe;
  b: Probe;
  start: number;
  last: number;
  j: Map<Probe, Vec>; // impulse on each body, N*s, measured while it had no other contact
  partial: Set<Probe>; // bodies that also touched something else during the collision, so missed part of it
  lastPush: number; // s, last substep the collision added to the impulse
}

interface Lasting {
  p: Probe;
  n: Vec | null; // surface it rests on
  fApplied: Vec | null;
  target: Vec; // contact force less friction, N
  touching: { other: Probe; n: Vec }[];
}

interface Label {
  text: string;
  x: number;
  y: number;
  color: string;
  align: CanvasTextAlign;
  away: Vec; // direction to move it if it collides with another label
  alpha: number;
}

export class Vectors {
  private probes: Probe[];
  private hits = new Map<string, Hit>();
  private t = 0;
  private named: number; // heaviest written mass; bodies with written masses share one scale so lengths compare
  private relative: number; // heaviest relative mass ("2M"), for bodies whose masses are written as ratios

  constructor(private world: World) {
    this.probes = world.movers.map((m) => ({
      mover: m,
      kg: m.kg ?? m.body.mass,
      hist: [],
      v: ZERO,
      normal: null,
      friction: null,
      pushes: [],
      applied: {},
      lastTouch: -Infinity,
      hitStart: -Infinity,
      raw: ZERO,
      tension: ZERO,
    }));
    this.named = Math.max(0, ...world.movers.map((m) => m.kg ?? 0));
    this.relative = Math.max(0, ...world.movers.filter((m) => m.kg == null && m.massLabel).map((m) => m.body.mass));
  }

  // the arrow kinds this sketch can show, for the legend
  kinds(): ArrowKind[] {
    const w = this.world;
    const k: ArrowKind[] = ["gravity"];
    if (w.surfaces.length || w.statics.length) k.push("normal");
    if (w.surfaces.length) k.push("friction");
    if (w.ropes.length) k.push("tension");
    if (w.springs.length) k.push("spring");
    if (w.kicks.length) k.push("push");
    k.push("velocity");
    if (w.movers.length > 1) k.push("impulse");
    return k;
  }

  // the heaviest written mass's weight is drawn 70 px long; a body with no written mass has an assumed
  // (area-based) mass, so it gets its own scale and no numbers rather than a misleading comparison
  private scaleKg(p: Probe) {
    return p.mover.kg != null ? this.named : p.mover.massLabel ? this.relative : p.kg;
  }

  // call after every physics substep
  record(ms: number) {
    const dt = ms / 1000;
    this.t += dt;
    const t = this.t;
    const lasting: Lasting[] = [];
    for (const p of this.probes) {
      const body = p.mover.body;
      p.hist.push({ t, x: body.position.x / PX_PER_M, y: body.position.y / PX_PER_M });
      while (p.hist.length && p.hist[0].t < t - WINDOW) p.hist.shift();
      const touching = this.touchingMovers(p);
      this.trackImpulse(p, touching, dt, t);
      const fit = fitMotion(p.hist, t);
      if (!fit) continue;
      p.v = fit.v;

      const n = supportNormal(this.world, p.mover);
      const applied = this.world.friction.get(body);
      const fApplied = applied ? mul(applied, FORCE_TO_N) : null;
      // forces the simulation applied directly (ropes, springs, pushes) are known; the rest is contact
      p.applied = {};
      for (const a of this.world.applied.get(body) ?? []) p.applied[a.kind] = add(p.applied[a.kind] ?? ZERO, mul(a.f, FORCE_TO_N));
      // rope tension is an impulse per substep: smooth it over a few substeps so the arrow does not flicker
      if (p.applied.tension) p.applied.tension = (p.tension = add(mul(p.tension, 0.8), mul(p.applied.tension, 0.2)));
      else p.tension = ZERO;
      const known = Object.values(p.applied).reduce((acc, f) => add(acc, f!), ZERO);
      const contact = sub(mul(sub(fit.a, { x: 0, y: G }), p.kg), known); // total contact force, N
      p.pushes = [];
      if (!touching.length && t - p.lastTouch >= HOLD) {
        if (!n) {
          p.normal = p.friction = null;
        } else {
          const tan = { x: -n.y, y: n.x };
          p.normal = mul(n, Math.max(0, dot(contact, n)));
          p.friction = mul(tan, dot(contact, tan));
        }
      } else if (touching.length && t - p.hitStart >= HIT + WINDOW) {
        lasting.push({ p, n, fApplied, target: sub(contact, fApplied ?? ZERO), touching });
      } else {
        p.normal = n ? mul(n, Math.max(0, p.kg * G * -n.y)) : null;
        p.friction = n ? fApplied : null;
      }
    }
    if (lasting.length) solveContacts(lasting);
  }

  // per substep during a collision: the velocity change along the contact normal that gravity and surface
  // friction do not explain is the push from the other body. A body touching two others at once cannot tell their
  // pushes apart, so the pair's impulse is measured from the body that touches only it.
  private trackImpulse(p: Probe, touching: { other: Probe; n: Vec }[], dt: number, t: number) {
    const raw = mul(Matter.Body.getVelocity(p.mover.body), 1000 / BASE_DELTA / PX_PER_M);
    const dv = sub(raw, p.raw);
    p.raw = raw;
    if (!touching.length) return;
    p.lastTouch = t;
    for (const c of touching) {
      const key = pairKey(p, c.other);
      let h = this.hits.get(key);
      if (!h || t - h.last > NEW_HIT) {
        h = { a: p, b: c.other, start: t, last: t, j: new Map(), partial: new Set(), lastPush: -Infinity };
        this.hits.set(key, h);
      }
      h.last = t;
      p.hitStart = Math.max(p.hitStart, h.start);
      if (touching.length > 1 && t - h.start <= HIT) h.partial.add(p);
    }
    if (touching.length !== 1) return;
    const { other, n } = touching[0];
    const h = this.hits.get(pairKey(p, other))!;
    if (t - h.start > HIT) return; // a lasting contact is drawn as normal forces instead
    const f = this.world.friction.get(p.mover.body);
    let byOthers = f ? dot(f, n) : 0;
    for (const a of this.world.applied.get(p.mover.body) ?? []) byOthers += dot(a.f, n);
    const fromSurface = (G * n.y + (byOthers * FORCE_TO_N) / p.mover.body.mass) * dt;
    const dj = p.kg * (dot(dv, n) - fromSurface);
    if (dj <= 0) return;
    h.j.set(p, add(h.j.get(p) ?? ZERO, mul(n, dj)));
    if (dj > 0.01 * p.kg) h.lastPush = t;
  }

  private touchingMovers(p: Probe) {
    const out: { other: Probe; n: Vec }[] = [];
    for (const pair of this.world.engine.pairs.list as Matter.Pair[]) {
      if (!pair.isActive) continue;
      const [a, b] = [pair.bodyA.parent, pair.bodyB.parent];
      const otherBody = a === p.mover.body ? b : b === p.mover.body ? a : null;
      const other = otherBody && this.probes.find((q) => q.mover.body === otherBody);
      if (!other) continue;
      // normal pointing from the other body toward this one
      let n = { x: pair.collision.normal.x, y: pair.collision.normal.y };
      if (dot(n, sub(p.mover.body.position, otherBody!.position)) < 0) n = mul(n, -1);
      out.push({ other, n });
    }
    return out;
  }

  draw(ctx: CanvasRenderingContext2D, s: number, at: (m: Mover) => Vec, running: boolean) {
    const fontPx = 13 / s;
    const labels: Label[] = [];
    ctx.save();
    ctx.font = `600 ${fontPx}px "Geist Variable", ui-sans-serif, system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = "middle";

    // setup labels: ramp angles and written masses
    for (const r of this.world.ramps) {
      const [lx, ly] = r.low;
      const dir = Math.sign(r.high[0] - lx); // horizontal toward the high end
      const R = 46;
      const a0 = dir > 0 ? -r.angle : Math.PI + r.angle;
      const a1 = dir > 0 ? 0 : Math.PI;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6 / s;
      ctx.beginPath();
      ctx.arc(lx, ly, R, Math.min(a0, a1), Math.max(a0, a1));
      ctx.stroke();
      const mid = (a0 + a1) / 2;
      const u = { x: Math.cos(mid), y: Math.sin(mid) };
      labels.push({ text: `θ = ${Math.round((r.angle * 180) / Math.PI)}°`, x: lx + u.x * (R + 10 / s), y: ly + u.y * (R + 10 / s), color: INK, align: dir > 0 ? "left" : "right", away: u, alpha: 1 });
    }
    for (const p of this.probes) {
      if (!p.mover.massLabel) continue;
      const c = at(p.mover);
      const r = p.mover.radius || Math.max(p.mover.region.w, p.mover.region.h) / 2;
      const text = p.mover.kg != null ? `${fmt(p.mover.kg)} kg` : `mass ${p.mover.massLabel}`;
      labels.push({ text, x: c.x - r * 0.75 - 4 / s, y: c.y - r * 0.75 - 4 / s, color: INK, align: "right", away: { x: -0.7, y: -0.7 }, alpha: 1 });
    }
    // pendulum string lengths, at the start of each string
    for (const r of this.world.ropes) {
      if (r.ends.length !== 1) continue;
      const [ox, oy] = r.ends[0].over;
      const c = at(r.ends[0].mover);
      const u = { x: (c.x - ox) / r.length, y: (c.y - oy) / r.length };
      const side = u.x > 0 ? -1 : 1; // label on the side away from where the string leans
      labels.push({ text: `L = ${fmt(r.length / PX_PER_M)} m`, x: ox + u.x * r.length * 0.35 + side * 14 / s, y: oy + u.y * r.length * 0.35, color: INK, align: side < 0 ? "right" : "left", away: { x: side, y: 0 }, alpha: 1 });
    }
    if (this.world.muBox === 0 && this.world.floor) {
      const xs = this.world.lines.flatMap((l) => l.seg.map((q) => q[0]));
      labels.push({ text: "frictionless floor (ice)", x: Math.min(...xs) + 4 / s, y: this.world.floor.y + 14 / s, color: COLORS.gravity, align: "left", away: { x: 0, y: 1 }, alpha: 1 });
    }
    if (this.world.springK != null && this.world.strands.length) {
      const sp = this.world.springs[0];
      labels.push({ text: `k = ${fmt(this.world.springK)} N/m (assumed)`, x: sp.anchor[0] + 10 / s, y: sp.anchor[1] - 12 / s, color: INK, align: "left", away: { x: 0, y: -1 }, alpha: 1 });
    }

    if (running) {
      const fade = Math.min(1, this.t / 0.2);
      for (const p of this.probes) {
        const c = at(p.mover);
        const named = p.mover.kg != null; // numbers only when the mass is known
        const weight = p.kg * G;
        const draw = (d: Vec, color: string, text: string, alpha = fade, thin = false, dashed = false) => {
          ctx.globalAlpha = alpha;
          arrow(ctx, c, d, color, s, labels, text, alpha, thin, dashed);
        };
        const force = (f: Vec | null, color: string, name: string) => {
          if (!f || len(f) < MIN_FRACTION * weight) return;
          draw(mul(f, 70 / (this.scaleKg(p) * G)), color, named ? `${name} = ${fmt(len(f))} N` : name);
        };
        force({ x: 0, y: weight }, COLORS.gravity, "mg");
        force(p.normal, COLORS.normal, "N");
        force(p.friction, COLORS.friction, "f");
        for (const push of p.pushes) force(push, COLORS.normal, "N");
        force(p.applied.tension ? p.tension : null, COLORS.tension, "T");
        force(p.applied.spring ?? null, COLORS.spring, "F_spring");
        force(p.applied.push ?? null, COLORS.push, "F_push");
        const speed = len(p.v);
        if (speed > 0.05) draw(mul(p.v, VEL_PX), COLORS.velocity, `v = ${fmt(speed)} m/s`, fade, true);
        for (const h of this.hits.values()) {
          if (h.a !== p && h.b !== p) continue;
          const other = h.a === p ? h.b : h.a;
          // the body that saw the whole collision measures it; the other gets the opposite (Newton's third law)
          const complete = (q: Probe) => h.j.has(q) && !h.partial.has(q);
          const from = complete(p) ? p : complete(other) ? other : len(h.j.get(p) ?? ZERO) >= len(h.j.get(other) ?? ZERO) ? p : other;
          const impulse = mul(h.j.get(from) ?? ZERO, from === p ? 1 : -1);
          const j = len(impulse);
          const age = this.t - h.lastPush;
          if (j < 0.05 * p.kg || age >= IMPULSE_SHOW) continue;
          const jPx = (j / (this.scaleKg(p) * 2)) * 70; // 2 m/s of change on the heaviest body = 70 px
          draw(mul(impulse, jPx / j), COLORS.impulse, named ? `J = ${fmt(j)} N·s` : "J", fade * Math.min(1, 2 * (1 - age / IMPULSE_SHOW)), false, true);
        }
      }
    }
    placeLabels(ctx, labels, fontPx, s);
    ctx.restore();
  }

  // a 1 m bar in page units, placed by the caller
  static scaleBar(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2 / s;
    ctx.beginPath();
    ctx.moveTo(x, y - 5 / s);
    ctx.lineTo(x, y + 5 / s);
    ctx.moveTo(x, y);
    ctx.lineTo(x + PX_PER_M, y);
    ctx.moveTo(x + PX_PER_M, y - 5 / s);
    ctx.lineTo(x + PX_PER_M, y + 5 / s);
    ctx.stroke();
    ctx.font = `600 ${12 / s}px "Geist Variable", ui-sans-serif, system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = "middle";
    label(ctx, "1 m", x + PX_PER_M / 2, y - 12 / s, INK, s, "center");
    ctx.restore();
  }
}

const INK = "#3b3a36";

const pairKey = (p: Probe, q: Probe) => [p.mover.shapeId, q.mover.shapeId].sort().join("|");

const fmt = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));

// least-squares quadratic through recent positions, evaluated at time t
function fitMotion(h: Probe["hist"], t: number): { v: Vec; a: Vec } | null {
  if (h.length < 5 || h[h.length - 1].t - h[0].t < WINDOW * 0.6) return null;
  const S = [0, 0, 0, 0, 0];
  const X = [0, 0, 0];
  const Y = [0, 0, 0];
  for (const p of h) {
    const u = p.t - t;
    for (let k = 0; k < 5; k++) S[k] += u ** k;
    for (let k = 0; k < 3; k++) {
      X[k] += p.x * u ** k;
      Y[k] += p.y * u ** k;
    }
  }
  const M = [
    [S[0], S[1], S[2]],
    [S[1], S[2], S[3]],
    [S[2], S[3], S[4]],
  ];
  const solve = (b: number[]) => {
    const d = det3(M);
    const col = (k: number) => det3(M.map((row, i) => row.map((v, j) => (j === k ? b[i] : v))));
    return [col(0) / d, col(1) / d, col(2) / d];
  };
  const cx = solve(X);
  const cy = solve(Y);
  return { v: { x: cx[1], y: cy[1] }, a: { x: 2 * cx[2], y: 2 * cy[2] } };
}

const det3 = (m: number[][]) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

function arrow(ctx: CanvasRenderingContext2D, from: Vec, d: Vec, color: string, s: number, labels: Label[], text: string, alpha: number, thin = false, dashed = false) {
  let L = len(d);
  if (L < 1e-6) return;
  if (L > MAX_ARROW) {
    d = mul(d, MAX_ARROW / L);
    L = MAX_ARROW;
  }
  const u = mul(d, 1 / L);
  const tip = add(from, d);
  const head = Math.min(11 / s, L * 0.45);
  const w = (thin ? 2.2 : 3) / s;
  ctx.save();
  ctx.lineCap = "round";
  // a pale outline keeps arrows readable over pencil strokes
  for (const [style, width] of [["rgba(255,253,247,0.85)", w + 3 / s], [color, w]] as const) {
    ctx.strokeStyle = style;
    ctx.fillStyle = style;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [6 / s, 4 / s] : []);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(tip.x - u.x * head * 0.8, tip.y - u.y * head * 0.8);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x - u.x * head - u.y * head * 0.5, tip.y - u.y * head + u.x * head * 0.5);
    ctx.lineTo(tip.x - u.x * head + u.y * head * 0.5, tip.y - u.y * head - u.x * head * 0.5);
    ctx.closePath();
    if (style === color) ctx.fill();
    else ctx.stroke();
  }
  ctx.restore();
  // label just past the tip, on the side the arrow points to
  const gap = 8 / s;
  const align = Math.abs(u.x) < 0.3 ? "center" : u.x > 0 ? "left" : "right";
  labels.push({ text, x: tip.x + u.x * gap, y: tip.y + u.y * (gap + 4 / s), color, align, away: u, alpha });
}

// Bodies in lasting contact: one unknown per surface a body rests on and one per touching pair (shared by both
// bodies, opposite directions), fitted to every body's measured contact force by least squares with no
// negative (pulling) contact. Projected Gauss-Seidel on the normal equations; the systems are tiny.
function solveContacts(group: Lasting[]) {
  const cols: { k: number; d: Vec }[][] = [];
  const surface = group.map((g, k) => (g.n ? cols.push([{ k, d: g.n }]) - 1 : -1));
  const pairCol = new Map<string, number>();
  const pushes = group.map((g, k) =>
    g.touching.map(({ other, n }) => {
      const key = pairKey(g.p, other);
      let c = pairCol.get(key);
      if (c === undefined) {
        c = cols.push([]) - 1;
        pairCol.set(key, c);
      }
      cols[c].push({ k, d: n });
      return c;
    }),
  );
  const m = cols.length;
  const Q = cols.map((a) => cols.map((b) => a.reduce((sum, ra) => sum + b.filter((rb) => rb.k === ra.k).reduce((s2, rb) => s2 + dot(ra.d, rb.d), 0), 0)));
  const c = cols.map((a) => a.reduce((sum, r) => sum + dot(r.d, group[r.k].target), 0));
  const x = new Array(m).fill(0);
  for (let sweep = 0; sweep < 300; sweep++)
    for (let i = 0; i < m; i++) {
      let r = c[i];
      for (let j = 0; j < m; j++) r -= Q[i][j] * x[j];
      x[i] = Math.max(0, x[i] + r / Q[i][i]);
    }
  group.forEach((g, k) => {
    g.p.normal = g.n ? mul(g.n, x[surface[k]]) : null;
    g.p.friction = g.n ? g.fApplied : null;
    g.p.pushes = g.touching.map(({ n }, i) => mul(n, x[pushes[k][i]]));
  });
}

// draw labels last, nudging each one away from its arrow until it clears the labels already placed
function placeLabels(ctx: CanvasRenderingContext2D, labels: Label[], fontPx: number, s: number) {
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const pad = 2 / s;
  for (const l of labels) {
    const w = ctx.measureText(l.text).width;
    const box = (x: number, y: number) => {
      const x0 = l.align === "left" ? x : l.align === "right" ? x - w : x - w / 2;
      return { x0: x0 - pad, y0: y - fontPx / 2 - pad, x1: x0 + w + pad, y1: y + fontPx / 2 + pad };
    };
    const perp = { x: -l.away.y, y: l.away.x };
    const step = fontPx * 1.1;
    const tries = [ZERO, mul(perp, step), mul(perp, -step), mul(l.away, step), mul(perp, 2 * step), mul(perp, -2 * step), mul(l.away, 2 * step)];
    let pos = { x: l.x, y: l.y };
    for (const o of tries) {
      const b = box(l.x + o.x, l.y + o.y);
      if (!placed.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0)) {
        pos = { x: l.x + o.x, y: l.y + o.y };
        break;
      }
    }
    placed.push(box(pos.x, pos.y));
    ctx.globalAlpha = l.alpha;
    label(ctx, l.text, pos.x, pos.y, l.color, s, l.align);
  }
  ctx.globalAlpha = 1;
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, s: number, align: CanvasTextAlign) {
  ctx.save();
  ctx.textAlign = align;
  ctx.lineJoin = "round";
  ctx.lineWidth = 4 / s;
  ctx.strokeStyle = "rgba(255,253,247,0.92)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}
