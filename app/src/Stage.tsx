import { useEffect, useRef } from "react";
import { COLORS, Vectors, type ArrowKind } from "./overlay";
import { buildWorld, step, tiePoint, type BuildOptions, type Mover, type Tie, type World } from "./physics";
import type { Point, Sample } from "./scene";
import { cutSprites, type Sprite } from "./sprites";

const LIFT_MS = 700; // drawing peels off the page before the simulation starts
const RUN_MS = 9000;
// strobe trail: a faded copy of each moving drawing at a fixed step of simulated time, like a multiple-exposure
// photo; pendulums and a box pushed along the floor move slowly, so their copies are spaced further apart in time
const STROBE_S = 0.1;
const STROBE_SWING_S = 0.2;
const STROBE_PUSH_S = 0.25;
const STROBE_MAX = 40;
const STROBE_ALPHA = 0.26;

export type Phase = "idle" | "lifting" | "running" | "done";

interface Props {
  sample: Sample;
  runId: number; // increments to start a run; 0 shows the page at rest
  showBodies: boolean;
  showVectors: boolean;
  showTrail?: boolean;
  speed?: number; // playback rate: simulated seconds per real second
  options?: BuildOptions;
  runMs?: number;
  onPhase?: (p: Phase) => void;
  onNotes?: (notes: string[]) => void;
  onStep?: (world: World, ms: number) => void; // after every physics substep, for measuring the outcome
  onDone?: (world: World) => void;
}

interface Prepared {
  world: World;
  sprites: Map<string, Sprite>;
  background: HTMLCanvasElement;
  view: { x: number; y: number; w: number; h: number };
}

interface Shot {
  m: Mover;
  x: number;
  y: number;
  angle: number;
}

// One copy per mover per tick. A mover's trail ends when it turns back (a pendulum at the far end of its swing,
// a ball bouncing off a box), so copies of the return trip never pile onto the outward one.
class Strobe {
  shots: Shot[] = [];
  readonly every: number;
  private next = 0;
  private last = new Map<Mover, { x: number; y: number; dx: number; dy: number; n: number }>();
  private ended = new Set<Mover>();

  constructor(world: World, opts: BuildOptions) {
    this.every = opts.push ? STROBE_PUSH_S : world.ropes.some((r) => r.ends.length === 1) ? STROBE_SWING_S : STROBE_S;
  }

  record(world: World) {
    if (world.t < this.next) return;
    this.next += this.every;
    for (const m of world.movers) {
      if (this.ended.has(m)) continue;
      const { x, y } = m.body.position;
      const prev = this.last.get(m);
      let dx = prev?.dx ?? 0, dy = prev?.dy ?? 0;
      if (prev) {
        const sx = x - prev.x, sy = y - prev.y;
        if (Math.hypot(sx, sy) > 0.5) {
          if (sx * dx + sy * dy < 0 || prev.n >= STROBE_MAX) {
            this.ended.add(m);
            continue;
          }
          (dx = sx), (dy = sy);
        }
      }
      this.shots.push({ m, x, y, angle: m.body.angle });
      this.last.set(m, { x, y, dx, dy, n: (prev?.n ?? 0) + 1 });
    }
  }
}

// Cutting sprites takes a moment; each sketch's cut-outs are made once and reused across runs.
const art = new WeakMap<Sample, Map<string, { sprites: Map<string, Sprite>; background: HTMLCanvasElement }>>();

export function inkOf(sample: Sample) {
  const { width: W, height: H } = sample.flat;
  const nd = sample.norm.data;
  return (x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    return xi < 0 || yi < 0 || xi >= W || yi >= H ? 0 : 255 - nd[(yi * W + xi) * 4];
  };
}

function prepare(sample: Sample, opts: BuildOptions): Prepared {
  const { width: W, height: H } = sample.flat;
  const world = buildWorld(sample.scene, W, H, inkOf(sample), opts);
  const regions = [...world.movers.map((m) => m.region), ...world.strands.map((s) => s.region)];
  const key = JSON.stringify(regions) + JSON.stringify(world.lines);
  const cache = art.get(sample) ?? new Map();
  art.set(sample, cache);
  let cut = cache.get(key);
  if (!cut) {
    const c = cutSprites(sample.flat, sample.norm, regions, world.lines);
    cut = { sprites: new Map(c.sprites.map((s) => [s.shapeId, s])), background: c.background };
    cache.set(key, cut);
  }
  // frame the drawing: all shapes plus a margin, kept inside the page
  const xs = sample.scene.shapes.flatMap((s) => [s.bbox[0] * W, s.bbox[2] * W]);
  const ys = sample.scene.shapes.flatMap((s) => [s.bbox[1] * H, s.bbox[3] * H]);
  const m = 0.08 * W;
  const x = Math.max(0, Math.min(...xs) - m);
  const y = Math.max(0, Math.min(...ys) - m);
  // hanging bodies fall below the drawing: leave room under them
  const below = world.movers.some((mv) => mv.hanging) ? 0.12 * H : 0;
  const view = { x, y, w: Math.min(W, Math.max(...xs) + m) - x, h: Math.min(H, Math.max(...ys) + m + below) - y };
  return { world, sprites: cut.sprites, background: cut.background, view };
}

const ease = (t: number) => 1 - (1 - t) ** 3;

export default function Stage({ sample, runId, showBodies, showVectors, showTrail = true, speed = 1, options, runMs = RUN_MS, onPhase, onNotes, onStep, onDone }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const showRef = useRef(showBodies);
  showRef.current = showBodies;
  const vectorsRef = useRef(showVectors);
  vectorsRef.current = showVectors;
  const trailRef = useRef(showTrail);
  trailRef.current = showTrail;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const cb = useRef({ onPhase, onNotes, onStep, onDone });
  cb.current = { onPhase, onNotes, onStep, onDone };

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const prep = prepare(sample, options ?? {});
    const { world, sprites, background } = prep;
    const vectors = new Vectors(world);
    const strobe = new Strobe(world, options ?? {});
    cb.current.onNotes?.(world.notes);
    const W = sample.flat.width;
    const H = sample.flat.height;

    let phase: Phase = runId > 0 ? "lifting" : "idle";
    cb.current.onPhase?.(phase);
    const t0 = performance.now();
    let last = t0;
    let raf = 0;

    const frame = (now: number) => {
      const elapsed = now - t0;
      let lift = 0;
      if (phase === "lifting") {
        lift = ease(Math.min(1, elapsed / LIFT_MS));
        if (elapsed >= LIFT_MS) {
          phase = "running";
          cb.current.onPhase?.(phase);
          last = now;
        }
      } else if (phase === "running" || phase === "done") {
        lift = 1;
      }
      if (phase === "running") {
        const dt = Math.min(50, now - last) * speedRef.current; // a stalled tab should not fling bodies
        last = now;
        step(world, dt, (ms) => {
          vectors.record(ms);
          strobe.record(world);
          cb.current.onStep?.(world, ms);
        });
        if (world.t * 1000 > runMs || world.stopped) {
          phase = "done";
          cb.current.onDone?.(world);
          cb.current.onPhase?.(phase);
        }
      }
      draw(ctx, canvas, prep, sprites, background, lift, showRef.current, vectorsRef.current ? vectors : null, trailRef.current ? strobe : null, phase, speedRef.current, W, H);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [sample, runId, options, runMs]);

  return <canvas ref={canvasRef} className="stage" />;
}

function draw(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  prep: Prepared,
  sprites: Map<string, Sprite>,
  background: HTMLCanvasElement,
  lift: number,
  showBodies: boolean,
  vectors: Vectors | null,
  strobe: Strobe | null,
  phase: Phase,
  speed: number,
  W: number,
  H: number,
) {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const v = prep.view;
  const s = Math.min(cw / v.w, ch / v.h);
  const ox = (cw - v.w * s) / 2 - v.x * s;
  const oy = (ch - v.h * s) / 2 - v.y * s;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
  ctx.imageSmoothingQuality = "high";
  // the page with the moving strokes removed; at rest the sprites sit exactly over their holes
  ctx.drawImage(background, 0, 0, W, H);

  if (strobe?.shots.length) {
    ctx.save();
    ctx.globalAlpha = STROBE_ALPHA;
    for (const sh of strobe.shots) {
      const sp = sprites.get(sh.m.shapeId);
      if (!sp) continue;
      ctx.save();
      ctx.translate(sh.x, sh.y);
      ctx.rotate(sh.angle - sh.m.angle0);
      ctx.drawImage(sp.canvas, -sp.cx, -sp.cy);
      ctx.restore();
    }
    ctx.restore();
  }

  // while lifting, glide from where it is drawn to where its body starts (resting on its support)
  const at = (m: Mover): { x: number; y: number } =>
    lift < 1 ? { x: m.drawn.x + (m.body.position.x - m.drawn.x) * lift, y: m.drawn.y + (m.body.position.y - m.drawn.y) * lift } : m.body.position;
  // ropes and springs: map each drawn segment onto where its two ends are now, turning and stretching its strokes
  const drawnTie = (t: Tie): Point =>
    t.kind === "fixed" ? t.p : t.kind === "body" ? tiePoint(t.mover, t.local, t.mover.drawn) : lerp(drawnTie(t.a), drawnTie(t.b), t.t);
  const nowTie = (t: Tie): Point => {
    if (t.kind === "fixed") return t.p;
    if (t.kind === "between") return lerp(nowTie(t.a), nowTie(t.b), t.t);
    const p = at(t.mover);
    return tiePoint(t.mover, t.local, p, t.mover.body.angle);
  };
  for (const st of prep.world.strands) {
    const sp = sprites.get(st.id);
    if (!sp) continue;
    const [d0, d1] = st.ends.map(drawnTie);
    const [c0, c1] = st.ends.map(nowTie);
    // the strip's own segment may be shorter than its ties (it stops at the bob's outline): map by the ties
    const ad = Math.atan2(d1[1] - d0[1], d1[0] - d0[0]);
    const ac = Math.atan2(c1[1] - c0[1], c1[0] - c0[0]);
    const k = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) / (Math.hypot(d1[0] - d0[0], d1[1] - d0[1]) || 1);
    ctx.save();
    ctx.translate(c0[0], c0[1]);
    ctx.rotate(ac);
    ctx.scale(k, 1);
    ctx.rotate(-ad);
    ctx.translate(-d0[0], -d0[1]);
    ctx.drawImage(sp.canvas, st.region.cx - sp.cx, st.region.cy - sp.cy);
    ctx.restore();
  }

  for (const m of prep.world.movers) {
    const sp = sprites.get(m.shapeId);
    if (!sp) continue;
    const { x, y } = at(m);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((m.body.angle - m.angle0) * lift); // the sprite is already drawn at the starting angle
    const k = 1 + 0.03 * lift;
    ctx.scale(k, k);
    if (lift > 0) {
      ctx.shadowColor = `rgba(50, 40, 25, ${0.35 * lift})`;
      ctx.shadowBlur = 10 * dpr * lift;
      ctx.shadowOffsetX = 3 * dpr * lift;
      ctx.shadowOffsetY = 7 * dpr * lift;
    }
    ctx.drawImage(sp.canvas, -sp.cx, -sp.cy);
    ctx.restore();
  }

  if (showBodies) drawBodies(ctx, prep.world, s);
  if (speed !== 1 && (phase === "lifting" || phase === "running")) {
    // say so on screen, so a recording in slow or fast motion is never mistaken for real time
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const text = `${speed}× ${speed < 1 ? "slow motion" : "speed"}`;
    ctx.font = "600 13px 'Geist Variable', ui-sans-serif, system-ui, -apple-system, sans-serif";
    const w = ctx.measureText(text).width + 20;
    ctx.fillStyle = "rgba(30, 28, 24, 0.75)";
    ctx.beginPath();
    ctx.roundRect(cw - w - 12, 12, w, 26, 13);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cw - w - 2, 25);
    ctx.restore();
  }
  if (vectors) {
    vectors.draw(ctx, s, at, phase === "running" || phase === "done");
    Vectors.scaleBar(ctx, v.x + 0.04 * v.w, v.y + v.h - 0.05 * v.h, s);
    if (phase === "running" || phase === "done") {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawLegend(ctx, vectors.kinds(), strobe?.shots.length ? strobe.every : 0);
    }
  }
}

const LEGEND: Record<ArrowKind, string> = {
  gravity: "gravity  mg",
  normal: "normal force  N",
  friction: "friction  f",
  tension: "rope tension  T",
  spring: "spring force",
  push: "push by Sketch Lab",
  velocity: "velocity  v",
  impulse: "impulse  J",
};

// screen-space key, so it is clear the arrows are drawn by Sketch Lab, not part of the sketch
function drawLegend(ctx: CanvasRenderingContext2D, kinds: ArrowKind[], strobe: number) {
  const rows = kinds.map((k) => [COLORS[k], LEGEND[k]] as const);
  const x = 12, y = 12, row = 19, w = 160;
  const extra = strobe ? row : 0;
  ctx.save();
  ctx.fillStyle = "rgba(255, 253, 247, 0.9)";
  ctx.strokeStyle = "rgba(60, 50, 30, 0.18)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, 26 + row * rows.length + extra, 8);
  ctx.fill();
  ctx.stroke();
  ctx.font = "600 11px 'Geist Variable', ui-sans-serif, system-ui, -apple-system, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#77736a";
  ctx.fillText("ADDED BY SKETCH LAB", x + 10, y + 14);
  ctx.font = "500 12px 'Geist Variable', ui-sans-serif, system-ui, -apple-system, sans-serif";
  rows.forEach(([color, text], i) => {
    const cy = y + 32 + i * row;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 10, cy);
    ctx.lineTo(x + 28, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 34, cy);
    ctx.lineTo(x + 27, cy - 4);
    ctx.lineTo(x + 27, cy + 4);
    ctx.fill();
    ctx.fillStyle = "#3b3a36";
    ctx.fillText(text, x + 42, cy);
  });
  if (strobe) {
    const cy = y + 32 + rows.length * row;
    ctx.fillStyle = "rgba(59, 58, 54, 0.3)";
    for (const dx of [13, 22, 31]) {
      ctx.beginPath();
      ctx.arc(x + dx, cy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#3b3a36";
    ctx.fillText(`copies every ${strobe} s`, x + 42, cy);
  }
  ctx.restore();
}

function drawBodies(ctx: CanvasRenderingContext2D, world: World, s: number) {
  ctx.save();
  ctx.lineWidth = 2 / s;
  const bodies = [...world.statics, ...world.movers.map((m) => m.body)];
  for (const b of bodies) {
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    for (const p of parts) {
      ctx.beginPath();
      p.vertices.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.strokeStyle = b.isStatic ? "rgba(37, 99, 235, 0.8)" : "rgba(220, 38, 38, 0.85)";
      ctx.fillStyle = b.isStatic ? "rgba(37, 99, 235, 0.08)" : "rgba(220, 38, 38, 0.08)";
      if (b.isStatic && world.floor?.implied && p === world.statics[0]) ctx.setLineDash([8 / s, 6 / s]);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
