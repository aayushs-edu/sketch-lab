// Build a Matter.js world from a parsed scene, in flattened-page pixels.
//
// Scale: one page pixel stands for 1 cm (PX_PER_M), so gravity is 980 px/s^2 and a letter page is a scene
// about 12 m wide. That keeps motion slow enough to watch; outcomes that a prediction asks about (which ball
// arrives first, whether a period changes) do not depend on scale.
import Matter from "matter-js";
import type { Point, Scene, Shape, ShapeType } from "./scene";
import { RECT_PAD, type Region } from "./sprites";
import { distToSegment, fitCircle, onLine, snapLine, type Ink, type Line, type Segment } from "./strokes";

export const PX_PER_M = 100;
export const G = 9.8; // m/s^2
const SNAP = 0.02; // snap a resting object onto a surface within this fraction of the page height
const FLOOR_DEPTH = 60;
const BALL_SIDES = 48;
const MU_BOX = 0.3; // sliding friction between a box and a drawn surface

export interface Mover {
  shapeId: string;
  body: Matter.Body;
  drawn: { x: number; y: number }; // where it is drawn; the body may start slightly moved to sit on its support
  region: Region;
  radius: number; // balls only
  kg: number | null; // mass written on the sketch; otherwise the body keeps an area-based mass and no value is shown
  massLabel: string | null; // the mass as written: "2 kg", or a relative mass such as "2M"
  hanging: boolean; // held by a rope or spring rather than resting on a surface
  angle0: number; // the body's starting angle; its sprite is drawn as photographed at this angle
  onRamp: Surface | null; // a box drawn sitting on a ramp's slope
}

// A point a rope or spring is tied to: fixed on the page, fixed on a moving body (offset from its center, in the
// body's frame), or part way along another strand (the joint between two springs in a row).
export type Tie = { kind: "fixed"; p: Point } | { kind: "body"; mover: Mover; local: Point } | { kind: "between"; a: Tie; b: Tie; t: number };

// a drawn rope or spring segment whose pencil strokes turn and stretch with its two ends
export interface Strand {
  id: string;
  region: Region;
  ends: [Tie, Tie];
}

// An inextensible rope from fixed points to bodies: a pendulum string (one end), or a rope over a pulley (two ends,
// their lengths summing to a constant). It can go slack but not stretch.
export interface Rope {
  ends: { mover: Mover; local: Point; over: Point; min: number }[]; // `over`: where the rope leaves the fixed support; `min`: shortest it can get
  length: number;
  swing: { mover: Mover; angle0: number; dir0: number } | null; // a pendulum bob turns with its string
}

export interface Spring {
  mover: Mover;
  local: Point;
  anchor: Point;
  rest: number; // px; the drawn length is taken as the natural length
  k: number; // N/m
}

// a push or pull Sketch Lab applies, shown with its own arrow
export interface Kick {
  mover: Mover;
  force: Point; // N
  from: number; // s
  to: number;
  reason: string;
}

export type Applied = { kind: "tension" | "spring" | "push"; f: Matter.Vector }; // Matter force units, last substep

export interface Ramp {
  high: Point;
  low: Point;
  angle: number; // radians from horizontal
}

export interface World {
  engine: Matter.Engine;
  movers: Mover[];
  statics: Matter.Body[];
  floor: { y: number; implied: boolean } | null;
  ramps: Ramp[];
  surfaces: Surface[]; // drawn surfaces that carry weight: ramp inclines and the floor
  friction: Map<Matter.Body, Matter.Vector>; // surface friction applied in the last substep, Matter force units
  applied: Map<Matter.Body, Applied[]>; // other forces applied in the last substep: rope tension, springs, pushes
  ropes: Rope[];
  springs: Spring[];
  kicks: Kick[];
  strands: Strand[];
  pulleys: { x: number; y: number; r: number }[];
  muBox: number; // sliding friction between boxes and drawn surfaces; 0 for an ice floor
  springK: number | null; // N/m, the same for every spring in the sketch
  t: number; // s simulated
  pending: number; // ms not yet simulated
  stopped: string | null; // why the run ended early (a box reached its pulley), or null
  lines: Line[]; // drawn static lines (ramp surfaces, ground) that moving sprites must leave on the page
  notes: string[]; // assumptions made while building, shown with the physics overlay
}

const px = (s: Shape, W: number, H: number) => {
  const [x0, y0, x1, y1] = s.bbox;
  return { x0: x0 * W, y0: y0 * H, x1: x1 * W, y1: y1 * H, w: (x1 - x0) * W, h: (y1 - y0) * H };
};

export interface Surface {
  a: Point; // high end
  b: Point; // low end
  out: Point; // unit normal pointing away from the solid side
}

export interface BuildOptions {
  muBox?: number; // override box friction (0 = ice)
  push?: { shapeId: string; force: Point; seconds: number }; // a push Sketch Lab gives at the start, N
}

const CONNECTORS: ShapeType[] = ["rope", "spring"];
const SUPPORTS: ShapeType[] = ["anchor", "pulley", "ground", "ramp"];
const K_STRETCH = 0.3; // springs are assumed stiff enough that the heaviest hanging load stretches them by this fraction

export function buildWorld(scene: Scene, W: number, H: number, ink?: Ink, opts: BuildOptions = {}): World {
  const engine = Matter.Engine.create({ positionIterations: 10, velocityIterations: 8 });
  engine.gravity.scale = (G * PX_PER_M) / 1e6; // Matter steps in ms: px/ms^2
  const notes: string[] = [];
  const statics: Matter.Body[] = [];
  const surfaces: Surface[] = [];
  const lines: Line[] = [];
  const ramps: Ramp[] = [];
  const shapes = scene.shapes;
  const of = (t: string) => shapes.filter((s) => s.type === t);
  const byId = new Map(shapes.map((s) => [s.id, s]));

  // What each rope or spring is tied to. The parser lists these; a connector added or moved in the correction
  // screen may have none, so fall back to whatever its ends touch.
  const ties = new Map<string, Shape[]>();
  for (const c of scene.connections) {
    const [conn, other] = CONNECTORS.includes(byId.get(c.from)?.type as ShapeType) ? [c.from, c.to] : [c.to, c.from];
    const a = byId.get(conn);
    const b = byId.get(other);
    if (!a || !b || !CONNECTORS.includes(a.type)) continue;
    ties.set(conn, [...(ties.get(conn) ?? []), b]);
    if (CONNECTORS.includes(b.type)) ties.set(b.id, [...(ties.get(b.id) ?? []), a]); // springs in a row: both ways
  }
  for (const s of shapes.filter((s) => CONNECTORS.includes(s.type) && !ties.has(s.id))) ties.set(s.id, touching(s, shapes, W, H));
  // bodies held up by a rope or spring that reaches a fixed support (directly, or through other springs)
  const held = new Set<string>();
  for (const [id, objs] of ties) {
    const reach = new Set<string>([id]);
    const stack = [id];
    while (stack.length) for (const o of ties.get(stack.pop()!) ?? []) if (CONNECTORS.includes(o.type) && !reach.has(o.id)) reach.add(o.id), stack.push(o.id);
    const fixed = [...reach].some((r) => (ties.get(r) ?? []).some((o) => SUPPORTS.includes(o.type)));
    if (fixed) for (const o of objs) if (o.type === "ball" || o.type === "box") held.add(o.id);
  }

  // Floor: the drawn ground line, or, if none is drawn, a level floor under the lowest ramp or box.
  let floor: World["floor"] = null;
  const grounds = of("ground");
  if (grounds.length) {
    const tracks = grounds
      .map((s) => px(s, W, H))
      .sort((p, q) => q.w - p.w)
      .map((g) => snapLine([[g.x0, (g.y0 + g.y1) / 2], [g.x1, (g.y0 + g.y1) / 2]], ink, [0, -1]));
    floor = { y: tracks[0][0].seg[0][1], implied: false }; // top of the longest ground line
    lines.push(...tracks.flat());
  } else {
    // a ramp's base is the clearest floor level; boxes drawn in perspective often sit a little lower.
    // Hanging bodies say nothing about where a floor is.
    const boxes = of("box").filter((s) => !held.has(s.id));
    const base = of("ramp").length ? of("ramp") : boxes;
    if (base.length) {
      floor = { y: Math.max(...base.map((s) => px(s, W, H).y1)), implied: true };
      notes.push(`No ground line drawn: assumed a level floor at the base of the ${of("ramp").length ? "ramp" : "lowest box"}.`);
    }
  }
  if (floor) {
    // the floor continues past the ends of the drawn line, so objects do not fall off the page
    statics.push(Matter.Bodies.rectangle(W / 2, floor.y + FLOOR_DEPTH / 2, W * 3, FLOOR_DEPTH, { isStatic: true, friction: 0.5 }));
    surfaces.push({ a: [-W, floor.y], b: [2 * W, floor.y], out: [0, -1] });
  }
  const snapToFloor = (y: number) => (floor && Math.abs(y - floor.y) < SNAP * H ? floor.y : y);

  for (const s of of("ramp")) {
    if (!s.incline) {
      notes.push(`${s.id}: no sloped surface was read, so it is not simulated.`);
      continue;
    }
    let [[ax, ay], [bx, by]] = s.incline.map(([x, y]) => [x * W, y * H]) as [Point, Point];
    if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay]; // a = high end
    const outward = (cx: number, cy: number): Point => {
      const len = Math.hypot(bx - ax, by - ay);
      const o: Point = [(by - ay) / len, -(bx - ax) / len];
      return o[0] * (cx - ax) + o[1] * (cy - ay) > 0 ? [-o[0], -o[1]] : o; // away from the solid corner
    };
    // a ramp drawn as a strip (or 3D wedge) has two parallel lines; objects rest on the outer one
    const tracks = snapLine([[ax, ay], [bx, by]], ink, outward(ax, by));
    lines.push(...tracks);
    [[ax, ay], [bx, by]] = tracks[0].seg;
    by = snapToFloor(by);
    const corner: Point = [ax, by]; // right angle under the high end
    const tri = [{ x: ax, y: ay }, { x: bx, y: by }, { x: corner[0], y: corner[1] }];
    const c = Matter.Vertices.centre(tri);
    statics.push(Matter.Bodies.fromVertices(c.x, c.y, [tri], { isStatic: true, friction: 0.5 }));
    surfaces.push({ a: [ax, ay], b: [bx, by], out: outward(...corner) });
    ramps.push({ high: [ax, ay], low: [bx, by], angle: Math.atan2(Math.abs(by - ay), Math.abs(bx - ax)) });
  }

  // Anchors (ceilings, walls) stay on the page; a wall also stops boxes.
  const anchorLines = new Map<string, Line>();
  for (const s of of("anchor")) {
    const p = px(s, W, H);
    const flat = p.w >= p.h;
    const seg: Segment = flat ? [[p.x0, (p.y0 + p.y1) / 2], [p.x1, (p.y0 + p.y1) / 2]] : [[(p.x0 + p.x1) / 2, p.y0], [(p.x0 + p.x1) / 2, p.y1]];
    const track = snapLine(seg, ink)[0];
    anchorLines.set(s.id, track);
    lines.push(track);
    if (!flat) {
      const [[x0, y0], [x1, y1]] = track.seg;
      statics.push(Matter.Bodies.rectangle((x0 + x1) / 2, (y0 + y1) / 2, 2 * track.tol + 2, Math.abs(y1 - y0), { isStatic: true }));
    }
  }
  // Pulleys are fixed in place (pinned to a ceiling or a ramp) and frictionless.
  const pulleys: World["pulleys"] = [];
  const pulleyOf = new Map<string, World["pulleys"][number]>();
  for (const s of of("pulley")) {
    const p = px(s, W, H);
    const c = fitCircle(ink, (p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, (p.w + p.h) / 4, () => false);
    const pulley = { x: c.cx, y: c.cy, r: c.r + c.band[1] };
    pulleys.push(pulley);
    pulleyOf.set(s.id, pulley);
    lines.push({ seg: [[c.cx, c.cy], [c.cx, c.cy]], tol: pulley.r + 2 }); // its strokes stay on the page
  }

  const movers: Mover[] = [];
  for (const s of of("ball")) {
    const p = px(s, W, H);
    const hanging = held.has(s.id);
    // measure the drawn circle itself, ignoring any line it touches
    const c = fitCircle(ink, (p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, (p.w + p.h) / 4, (x, y) => onLine(lines, x, y, 1));
    const drawn = { x: c.cx, y: c.cy };
    const r = c.r + 1; // the stroke's outer half rests on the surface
    const start = hanging ? drawn : restOnSurface(drawn, r, surfaces);
    // Matter's own circle has at most one side per pixel of radius and rolls like a bumpy polygon, losing speed.
    // friction 0: friction with surfaces is applied by surfaceFriction instead
    const body = Matter.Bodies.polygon(start.x, start.y, BALL_SIDES, r, { friction: 0, frictionAir: 0, restitution: 0.15 });
    const mass = massOf(s);
    if (mass) Matter.Body.setMass(body, mass.kg);
    Matter.Body.setInertia(body, 0.4 * body.mass * r * r); // a solid ball; Matter's default is 4x a disc's, which rolls far too slowly
    movers.push({ shapeId: s.id, body, drawn, radius: r, kg: mass?.known ? mass.kg : null, massLabel: mass?.label ?? null, hanging, angle0: 0, onRamp: null, region: { shapeId: s.id, kind: "disc", cx: c.cx, cy: c.cy, r: c.r + c.band[1] + 2, ring: c.r, band: c.band, w: 0, h: 0 } });
  }
  for (const s of of("box")) {
    const p = px(s, W, H);
    const drawn = { x: (p.x0 + p.x1) / 2, y: (p.y0 + p.y1) / 2 };
    // a box drawn on a ramp's slope sits tilted on it; its drawn outline is the tilted box
    const ramp = surfaces.find((f) => f.out[1] > -0.995 && f.out[1] < -0.2 && sitsOn(p, f));
    const hanging = held.has(s.id) && !ramp;
    let body: Matter.Body;
    let angle0 = 0;
    if (ramp) {
      const dx = ramp.b[0] - ramp.a[0];
      const dy = ramp.b[1] - ramp.a[1];
      angle0 = Math.atan2(dx > 0 ? dy : -dy, Math.abs(dx)); // along the slope, left to right
      const c = Math.cos(angle0);
      const sn = Math.abs(Math.sin(angle0));
      // undo the tilt: a w x h box turned by theta covers (w c + h s) x (w s + h c)
      const det = c * c - sn * sn;
      let w = (p.w * c - p.h * sn) / det;
      let h = (p.h * c - p.w * sn) / det;
      if (!(det > 0.2 && w > 0.3 * p.w && h > 0.3 * p.h)) w = h = (p.w + p.h) / 2 / (c + sn);
      // rest it on the slope under its drawn center
      const L2 = dx * dx + dy * dy;
      const t = ((drawn.x - ramp.a[0]) * dx + (drawn.y - ramp.a[1]) * dy) / L2;
      const foot = [ramp.a[0] + t * dx, ramp.a[1] + t * dy];
      body = Matter.Bodies.rectangle(foot[0] + ramp.out[0] * (h / 2 + 0.5), foot[1] + ramp.out[1] * (h / 2 + 0.5), w, h, { friction: 0, frictionAir: 0, restitution: 0.05, angle: angle0 });
    } else {
      // a box drawn near the floor, or below it (perspective), rests on it
      const onFloor = !hanging && floor && p.y1 > floor.y - SNAP * H;
      const y = onFloor ? floor!.y - p.h / 2 : drawn.y;
      body = Matter.Bodies.rectangle(drawn.x, y, p.w, p.h, { friction: 0, frictionAir: 0, restitution: 0.05 });
    }
    const mass = massOf(s);
    if (mass) Matter.Body.setMass(body, mass.kg);
    const bw = Math.hypot(body.vertices[1].x - body.vertices[0].x, body.vertices[1].y - body.vertices[0].y);
    const bh = Math.hypot(body.vertices[2].x - body.vertices[1].x, body.vertices[2].y - body.vertices[1].y);
    Matter.Body.setInertia(body, (body.mass * (bw * bw + bh * bh)) / 12);
    // a box on a rope or spring is kept at its angle: its strings are drawn to its top or side, and real hanging
    // masses are hung from their center line
    if (hanging || ramp || [...ties.values()].some((o) => o.some((x) => x.id === s.id))) Matter.Body.setInertia(body, Infinity);
    movers.push({ shapeId: s.id, body, drawn, radius: 0, kg: mass?.known ? mass.kg : null, massLabel: mass?.label ?? null, hanging, angle0, onRamp: ramp ?? null, region: { shapeId: s.id, kind: "rect", cx: drawn.x, cy: drawn.y, r: 0, ring: 0, band: [0, 0], w: p.w + 2 * RECT_PAD, h: p.h + 2 * RECT_PAD } });
  }
  const moverOf = new Map(movers.map((m) => [m.shapeId, m]));

  const world: World = {
    engine, movers, statics, floor, ramps, surfaces, lines, notes, pulleys,
    friction: new Map(), applied: new Map(), ropes: [], springs: [], kicks: [], strands: [],
    muBox: opts.muBox ?? MU_BOX, springK: null, t: 0, pending: 0, stopped: null,
  };

  // ropes: a pendulum string from a fixed point to one body, or a rope over a pulley joining two bodies
  for (const rope of of("rope")) {
    const objs = ties.get(rope.id) ?? [];
    const bodies = objs.map((o) => moverOf.get(o.id)).filter((m): m is Mover => !!m);
    const pulley = objs.find((o) => o.type === "pulley");
    const anchor = objs.find((o) => o.type === "anchor");
    if (pulley && bodies.length === 2) {
      const pl = pulleyOf.get(pulley.id)!;
      const ends: Rope["ends"] = [];
      for (const m of bodies) {
        const box = m.body.bounds;
        if (m.onRamp) {
          // the rope runs up the slope from the box's face to the top of the pulley
          const dir = { x: Math.cos(m.angle0), y: Math.sin(m.angle0) };
          const sgn = Math.sign((pl.x - m.body.position.x) * dir.x + (pl.y - m.body.position.y) * dir.y) || 1;
          const bw = Math.hypot(m.body.vertices[1].x - m.body.vertices[0].x, m.body.vertices[1].y - m.body.vertices[0].y);
          const local: Point = [(sgn * bw) / 2, 0]; // body frame: the middle of the face toward the pulley
          const over = tangentOver([pl.x, pl.y], pl.r, tiePoint(m, local));
          const at = tiePoint(m, local, m.drawn); // where the rope meets the box as drawn
          const track = snapLine([over, at], ink)[0];
          ends.push({ mover: m, local, over, min: pl.r + 3 });
          world.strands.push({ id: `${rope.id}:${m.shapeId}`, region: strip(rope.id + ":" + m.shapeId, track.seg[0], track.seg[1], track.tol + 2), ends: [{ kind: "fixed", p: over }, { kind: "body", mover: m, local }] });
          continue;
        }
        if (box.min.y < pl.y) break; // only bodies hanging below the pulley
        const side = Math.sign(m.drawn.x - pl.x) || 1;
        // the drawn strand: a near-vertical line from the side of the pulley down to the body
        const top = m.radius ? m.drawn.y - m.radius : box.min.y;
        // pulleys are often drawn as ovals: look for the strand's column near the pulley's side, below it
        let x = pl.x + side * pl.r;
        if (ink) {
          const y0 = pl.y + pl.r + 0.2 * (top - pl.y - pl.r);
          const y1 = top - 0.2 * (top - pl.y - pl.r);
          let best = -1;
          for (let cx = Math.round(x - 1.2 * pl.r); cx <= x + 1.2 * pl.r; cx++) {
            let sum = 0;
            for (let y = y0; y <= y1; y += 2) sum += ink(cx, y);
            if (sum > best) [best, x] = [sum, cx];
          }
        }
        const track = snapLine([[x, pl.y + 0.5 * pl.r], [x, top - 2]], ink)[0];
        const sx = (track.seg[0][0] + track.seg[1][0]) / 2;
        const over: Point = [sx, pl.y];
        const local: Point = [sx - m.drawn.x, top - m.drawn.y];
        ends.push({ mover: m, local, over, min: pl.r + 3 });
        world.strands.push({ id: `${rope.id}:${m.shapeId}`, region: strip(rope.id + ":" + m.shapeId, over, [sx, top - 1], track.tol + 2), ends: [{ kind: "fixed", p: over }, { kind: "body", mover: m, local }] });
      }
      if (ends.length === 2) {
        world.ropes.push({ ends, length: ends.reduce((sum, e) => sum + Math.hypot(...(sub2(e.over, tiePoint(e.mover, e.local)))), 0), swing: null });
        continue;
      }
      world.strands = world.strands.filter((s) => !s.id.startsWith(rope.id + ":"));
      notes.push(`${rope.id}: a rope over a pulley is simulated only with both ends hanging below it.`);
      continue;
    }
    if (bodies.length === 1 && (anchor || pulley)) {
      const m = bodies[0];
      const fixed = anchor ? anchorLines.get(anchor.id)! : null;
      const geo = pendulumString(rope, m, fixed, W, H, ink);
      const local: Point = [0, 0];
      const dir0 = Math.atan2(m.drawn.y - geo.pivot[1], m.drawn.x - geo.pivot[0]);
      world.ropes.push({ ends: [{ mover: m, local, over: geo.pivot, min: 0 }], length: Math.hypot(m.drawn.x - geo.pivot[0], m.drawn.y - geo.pivot[1]), swing: m.radius ? { mover: m, angle0: 0, dir0 } : null });
      world.strands.push({ id: rope.id, region: strip(rope.id, geo.pivot, geo.end, geo.tol + 2), ends: [{ kind: "fixed", p: geo.pivot }, { kind: "body", mover: m, local: [geo.end[0] - m.drawn.x, geo.end[1] - m.drawn.y] }] });
      // a pendulum drawn hanging straight down would just hang there: Sketch Lab pulls it aside first
      if (Math.abs(Math.cos(dir0)) < Math.sin((4 * Math.PI) / 180))
        world.kicks.push({ mover: m, force: [m.body.mass * G * 0.8, 0], from: 0, to: 0.25, reason: "pulled aside by Sketch Lab" });
      continue;
    }
    if (bodies.length) notes.push(`${rope.id}: a rope between two moving objects is not simulated.`);
  }

  // springs: chains of drawn springs from a fixed support to a body. A chain acts as one spring (in series)
  // whose joints move in proportion.
  const springShapes = of("spring");
  const used = new Set<string>();
  const chains: { parts: Shape[]; fixed: Shape; mover: Mover }[] = [];
  for (const s of springShapes) {
    if (used.has(s.id)) continue;
    const objs = ties.get(s.id) ?? [];
    const fixed = objs.find((o) => SUPPORTS.includes(o.type));
    if (!fixed) continue;
    const parts = [s];
    let cur = s;
    let mover: Mover | undefined;
    for (let guard = 0; guard < 6; guard++) {
      const next = (ties.get(cur.id) ?? []).filter((o) => o.id !== fixed.id && !parts.includes(o));
      mover = next.map((o) => moverOf.get(o.id)).find((m) => m);
      if (mover) break;
      const nextSpring = next.find((o) => o.type === "spring");
      if (!nextSpring) break;
      parts.push(nextSpring);
      cur = nextSpring;
    }
    if (!mover) continue;
    parts.forEach((p) => used.add(p.id));
    chains.push({ parts, fixed, mover });
  }
  if (chains.length) {
    // spring stiffness is never drawn: one k for the whole sketch, chosen so the heaviest load on a single drawn
    // spring would stretch it by K_STRETCH of its length; two springs side by side are then twice as stiff
    const geos = chains.map((c) => ({ c, segs: c.parts.map((p) => springAxis(p, W, H, c.fixed, anchorLines)) }));
    const k = Math.max(...geos.map(({ c, segs }) => {
      const L = segs.reduce((sum, g) => sum + Math.hypot(g[1][0] - g[0][0], g[1][1] - g[0][1]), 0);
      return (c.mover.body.mass * G) / (K_STRETCH * (L / PX_PER_M));
    }));
    world.springK = k;
    for (const { c, segs } of geos) {
      const anchor = segs[0][0];
      const end = segs[segs.length - 1][1];
      const local: Point = [end[0] - c.mover.drawn.x, end[1] - c.mover.drawn.y];
      const lengths = segs.map((g) => Math.hypot(g[1][0] - g[0][0], g[1][1] - g[0][1]));
      const total = lengths.reduce((a, b) => a + b, 0);
      world.springs.push({ mover: c.mover, local, anchor, rest: total, k: k / c.parts.length });
      const fixedTie: Tie = { kind: "fixed", p: anchor };
      const bodyTie: Tie = { kind: "body", mover: c.mover, local };
      let acc = 0;
      c.parts.forEach((p, i) => {
        const tie = (t: number): Tie => (t <= 0 ? fixedTie : t >= 1 ? bodyTie : { kind: "between", a: fixedTie, b: bodyTie, t });
        const t0 = acc / total;
        acc += lengths[i];
        const hw = Math.min(px(p, W, H).w, px(p, W, H).h) / 2 + 3;
        world.strands.push({ id: p.id, region: strip(p.id, segs[i][0], segs[i][1], hw), ends: [tie(t0), tie(acc / total)] });
      });
      // a spring lying along the floor is at its natural length as drawn and would not move: Sketch Lab pulls the
      // body away from the wall and lets go
      const dx = end[0] - anchor[0];
      const dy = end[1] - anchor[1];
      if (!c.mover.hanging || Math.abs(dy) < 0.5 * Math.abs(dx)) {
        const u = Math.hypot(dx, dy) || 1;
        const pull = (k / c.parts.length) * K_STRETCH * (total / PX_PER_M) * 1.5;
        world.kicks.push({ mover: c.mover, force: [(dx / u) * pull, (dy / u) * pull], from: 0, to: 0.5, reason: "pulled by Sketch Lab" });
      }
    }
  }
  for (const s of springShapes) if (!used.has(s.id)) notes.push(`${s.id}: a spring must join a fixed support to a ball or box to be simulated.`);

  if (opts.push) {
    const m = moverOf.get(opts.push.shapeId);
    if (m) world.kicks.push({ mover: m, force: opts.push.force, from: 0, to: opts.push.seconds, reason: "pushed by Sketch Lab" });
  }

  Matter.Composite.add(engine.world, [...statics, ...movers.map((m) => m.body)]);
  return world;
}

// whether a drawn box (page px) sits on a sloped surface: the slope passes through the lower part of its box
function sitsOn(p: { x0: number; y0: number; x1: number; y1: number; w: number; h: number }, f: Surface) {
  const cx = (p.x0 + p.x1) / 2;
  const [ax, ay] = f.a;
  const [bx, by] = f.b;
  if (cx < Math.min(ax, bx) || cx > Math.max(ax, bx)) return false;
  const y = ay + ((cx - ax) / (bx - ax)) * (by - ay);
  return y > p.y0 + 0.45 * p.h && y < p.y1 + 0.15 * p.h;
}

const strip = (shapeId: string, a: Point, b: Point, hw: number): Region => ({
  shapeId, kind: "strip", cx: a[0], cy: a[1], r: hw, ring: 0, band: [0, 0], w: 0, h: 0, seg: [a, b],
});

// shapes whose boxes a connector's box touches, for connectors the parser did not tie to anything
function touching(c: Shape, shapes: Shape[], W: number, H: number): Shape[] {
  const a = px(c, W, H);
  const pad = 0.015 * Math.max(W, H);
  return shapes.filter((s) => {
    if (s === c) return false;
    const b = px(s, W, H);
    return b.x0 - pad < a.x1 && b.x1 + pad > a.x0 && b.y0 - pad < a.y1 && b.y1 + pad > a.y0;
  });
}

// The drawn string of a pendulum: which diagonal of the rope's box it runs along, snapped onto its stroke, and
// where it meets the support (the pivot) and the bob.
function pendulumString(rope: Shape, m: Mover, support: Line | null, W: number, H: number, ink?: Ink) {
  const p = px(rope, W, H);
  const c: Point = [m.drawn.x, m.drawn.y];
  const near = (q: Point) => Math.hypot(q[0] - c[0], q[1] - c[1]);
  // the end nearer the bob is the bottom; try both diagonals and keep the one that points at the bob
  const diags: Segment[] = [[[p.x0, p.y0], [p.x1, p.y1]], [[p.x1, p.y0], [p.x0, p.y1]], [[(p.x0 + p.x1) / 2, p.y0], [(p.x0 + p.x1) / 2, p.y1]]];
  const oriented = diags.map(([a, b]) => (near(a) < near(b) ? ([b, a] as Segment) : ([a, b] as Segment)));
  const aim = (s: Segment) => {
    const [[ax, ay], [bx, by]] = s;
    const L = Math.hypot(bx - ax, by - ay) || 1;
    return Math.abs((bx - ax) * (ay - c[1]) - (ax - c[0]) * (by - ay)) / L; // distance from the bob to the line
  };
  let seg = oriented.reduce((best, s) => (aim(s) < aim(best) ? s : best));
  // a string drawn next to a dimension line gives two tracks; the string is the one that points at the bob
  const tracks = snapLine(seg, ink);
  const track = tracks.reduce((best, t) => (aim(t.seg) < aim(best.seg) ? t : best));
  seg = near(track.seg[0]) < near(track.seg[1]) ? [track.seg[1], track.seg[0]] : track.seg;
  let [[ax, ay], [bx, by]] = seg;
  // extend the top to the support line
  let pivot: Point = [ax, ay];
  if (support) {
    const [[sx, sy], [tx, ty]] = support.seg;
    const d1x = bx - ax, d1y = by - ay, d2x = tx - sx, d2y = ty - sy;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) > 1e-6) {
      const u = ((sx - ax) * d2y - (sy - ay) * d2x) / den;
      if (u > -0.5 && u < 0.5) pivot = [ax + u * d1x, ay + u * d1y];
    }
  }
  // the bottom of the string is where it meets the bob's outline
  const L = Math.hypot(c[0] - pivot[0], c[1] - pivot[1]) || 1;
  const reach = m.radius ? m.region.r : Math.min(m.region.w, m.region.h) / 2;
  const end: Point = [pivot[0] + ((c[0] - pivot[0]) * (L - reach)) / L, pivot[1] + ((c[1] - pivot[1]) * (L - reach)) / L];
  void bx, by;
  return { pivot, end, tol: track.tol };
}

const sub2 = (a: Point, b: Point): [number, number] => [a[0] - b[0], a[1] - b[1]];

// where a rope from point A leaves a pulley (center c, radius r) when it passes over the top
function tangentOver(c: Point, r: number, A: Point): Point {
  const dx = A[0] - c[0];
  const dy = A[1] - c[1];
  const d = Math.hypot(dx, dy);
  if (d <= r) return [c[0], c[1] - r];
  const phi = Math.atan2(dy, dx);
  const beta = Math.acos(r / d);
  const p1: Point = [c[0] + r * Math.cos(phi + beta), c[1] + r * Math.sin(phi + beta)];
  const p2: Point = [c[0] + r * Math.cos(phi - beta), c[1] + r * Math.sin(phi - beta)];
  return p1[1] < p2[1] ? p1 : p2;
}

// a drawn spring's axis, from its end at the fixed support to its other end
function springAxis(s: Shape, W: number, H: number, fixed: Shape, anchorLines: Map<string, Line>): Segment {
  const p = px(s, W, H);
  const vertical = p.h >= p.w;
  let a: Point = vertical ? [(p.x0 + p.x1) / 2, p.y0] : [p.x0, (p.y0 + p.y1) / 2];
  let b: Point = vertical ? [(p.x0 + p.x1) / 2, p.y1] : [p.x1, (p.y0 + p.y1) / 2];
  const f = px(fixed, W, H);
  const fc: Point = [(f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2];
  const line = anchorLines.get(fixed.id);
  const dist = (q: Point) => (line ? distToSegment(q[0], q[1], line.seg) : Math.hypot(q[0] - fc[0], q[1] - fc[1]));
  if (dist(b) < dist(a)) [a, b] = [b, a];
  return [a, b];
}

// A mass written next to a shape: "2kg", "0.5 kg", "500 g" are known masses. "M", "2M", "3m" are relative:
// M is simulated as 1 kg, so ratios are right but no newton values are shown.
const REL_KG = 1;
function massOf(s: Shape): { kg: number; known: boolean; label: string } | null {
  const a = s.annotation?.trim() ?? "";
  const m = a.match(/(\d+(?:\.\d+)?)\s*(kg|g)\b/i);
  if (m) {
    const v = parseFloat(m[1]) * (m[2].toLowerCase() === "g" ? 0.001 : 1);
    return v > 0 ? { kg: v, known: true, label: `${+v.toFixed(3)} kg` } : null;
  }
  const r = a.match(/^(\d+(?:\.\d+)?)?\s*([mM])$/);
  if (r) {
    const k = r[1] ? parseFloat(r[1]) : 1;
    return k > 0 ? { kg: k * REL_KG, known: false, label: `${r[1] ?? ""}${r[2]}` } : null;
  }
  return null;
}

// If a ball is drawn touching or slightly into a surface, move it along the surface normal so it
// rests exactly on it; a ball drawn clearly in the air is left where it is.
function restOnSurface(c: { x: number; y: number }, r: number, surfaces: Surface[]) {
  let best: { x: number; y: number; gap: number } | null = null;
  for (const s of surfaces) {
    const [ax, ay] = s.a;
    const dx = s.b[0] - ax;
    const dy = s.b[1] - ay;
    const t = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.y - ay) * dy) / (dx * dx + dy * dy)));
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const d = (c.x - qx) * s.out[0] + (c.y - qy) * s.out[1]; // signed distance from the surface
    const gap = Math.abs(d - r);
    if (d > -r && gap < 0.5 * r && (!best || gap < best.gap))
      best = { x: qx + s.out[0] * (r + 0.5), y: qy + s.out[1] * (r + 0.5), gap };
  }
  return best ?? c;
}

// Advance by `ms` in fixed substeps; time left over carries to the next call, so the simulation keeps real time
// whatever the display's frame rate.
export function step(world: World, ms: number, after?: (sub: number) => void) {
  const sub = 1000 / 120;
  world.pending += ms;
  for (; world.pending >= sub - 1e-6; world.pending -= sub) {
    if (world.stopped) return;
    world.applied.clear();
    applyForces(world);
    ropeTension(world);
    surfaceFriction(world, sub);
    Matter.Engine.update(world.engine, sub);
    holdRopes(world, sub);
    world.t += sub / 1000;
    after?.(sub);
  }
}

// a body's speed in m/s (Matter reports px per 1/60 s)
export const speedOf = (b: Matter.Body) => {
  const v = Matter.Body.getVelocity(b);
  return (Math.hypot(v.x, v.y) * 1000) / BASE_DELTA / PX_PER_M;
};

const N_TO_MATTER = PX_PER_M / 1e6; // newtons to Matter force units (mass * px/ms^2)

function record(world: World, b: Matter.Body, kind: Applied["kind"], f: Matter.Vector) {
  const list = world.applied.get(b) ?? [];
  list.push({ kind, f });
  world.applied.set(b, list);
}

export const tiePoint = (m: Mover, local: Point, pos: { x: number; y: number } = m.body.position, angle = pos === m.body.position ? m.body.angle : m.angle0): Point => [
  pos.x + local[0] * Math.cos(angle) - local[1] * Math.sin(angle),
  pos.y + local[0] * Math.sin(angle) + local[1] * Math.cos(angle),
];

// springs (Hooke's law, pull and push) and Sketch Lab's own pushes
function applyForces(world: World) {
  for (const s of world.springs) {
    const b = s.mover.body;
    const [x, y] = tiePoint(s.mover, s.local);
    const dx = x - s.anchor[0];
    const dy = y - s.anchor[1];
    const L = Math.hypot(dx, dy) || 1;
    const f = (s.k * (L - s.rest)) / PX_PER_M; // N, positive when stretched
    const F = { x: (-f * dx) / L * N_TO_MATTER, y: (-f * dy) / L * N_TO_MATTER };
    Matter.Body.applyForce(b, b.position, F);
    record(world, b, "spring", F);
  }
  for (const k of world.kicks) {
    if (world.t < k.from || world.t >= k.to) continue;
    const b = k.mover.body;
    const F = { x: k.force[0] * N_TO_MATTER, y: k.force[1] * N_TO_MATTER };
    Matter.Body.applyForce(b, b.position, F);
    record(world, b, "push", F);
  }
}

// The tension that keeps each taut rope at its length, from the rope's acceleration constraint: the ends' pulls along
// the rope (gravity, springs, pushes) and the centripetal terms v^2/d of ends swinging around their supports must
// cancel. Applying it before the step keeps a pendulum's energy; the correction after the step only removes drift.
function ropeTension(world: World) {
  const g = world.engine.gravity;
  for (const r of world.ropes) {
    let num = 0;
    let W = 0;
    let len = 0;
    const ends = r.ends.map((e) => {
      const b = e.mover.body;
      const [x, y] = tiePoint(e.mover, e.local);
      const dx = e.over[0] - x;
      const dy = e.over[1] - y;
      const d = Math.hypot(dx, dy) || 1;
      const u = { x: dx / d, y: dy / d }; // toward the support
      const v = Matter.Body.getVelocity(b);
      const vx = v.x / BASE_DELTA;
      const vy = v.y / BASE_DELTA; // px/ms
      const vPerp = vx * -u.y + vy * u.x;
      const a = { x: g.x * g.scale, y: g.y * g.scale };
      for (const f of world.applied.get(b) ?? []) (a.x += f.f.x / b.mass), (a.y += f.f.y / b.mass);
      num += (vPerp * vPerp) / d - (a.x * u.x + a.y * u.y);
      W += 1 / b.mass;
      len += d;
      return { b, u };
    });
    if (len < r.length - 0.5) continue; // slack
    const T = num / W; // Matter force units
    if (T <= 0) continue;
    for (const { b, u } of ends) {
      const F = { x: u.x * T, y: u.y * T };
      Matter.Body.applyForce(b, b.position, F);
      record(world, b, "tension", F);
    }
  }
}

// Ropes cannot stretch: after each step, pull bodies back to the rope's length (sharing the correction by mass,
// as the rope pulls both ends equally) and cancel the velocity that would stretch it. The velocity removed is the
// tension's impulse, which is recorded as the tension force.
function holdRopes(world: World, dt: number) {
  for (const r of world.ropes) {
    const ends = r.ends.map((e) => {
      const [x, y] = tiePoint(e.mover, e.local);
      const dx = e.over[0] - x;
      const dy = e.over[1] - y;
      const d = Math.hypot(dx, dy) || 1;
      return { e, d, u: { x: dx / d, y: dy / d }, w: 1 / e.mover.body.mass };
    });
    const W = ends.reduce((s, x) => s + x.w, 0);
    const C = ends.reduce((s, x) => s + x.d, 0) - r.length;
    if (C > 0) for (const x of ends) Matter.Body.translate(x.e.mover.body, { x: x.u.x * (C * x.w) / W, y: x.u.y * (C * x.w) / W });
    // rate the rope would lengthen at
    const vs = ends.map((x) => Matter.Body.getVelocity(x.e.mover.body));
    const rate = -ends.reduce((s, x, i) => s + vs[i].x * x.u.x + vs[i].y * x.u.y, 0);
    const taut = C > -0.5;
    if (taut && rate > 0) {
      const imp = rate / W; // mass * (px per base step)
      ends.forEach((x, i) => {
        Matter.Body.setVelocity(x.e.mover.body, { x: vs[i].x + x.u.x * imp * x.w, y: vs[i].y + x.u.y * imp * x.w });
        record(world, x.e.mover.body, "tension", { x: (x.u.x * imp) / BASE_DELTA / dt, y: (x.u.y * imp) / BASE_DELTA / dt });
      });
    } else if (taut) ends.forEach((x) => record(world, x.e.mover.body, "tension", { x: 0, y: 0 }));
    if (r.swing) {
      const b = r.swing.mover.body;
      const e = r.ends[0];
      Matter.Body.setAngle(b, r.swing.angle0 + Math.atan2(b.position.y - e.over[1], b.position.x - e.over[0]) - r.swing.dir0);
      Matter.Body.setAngularVelocity(b, 0);
    }
    // a body pulled up into its pulley ends the run (the real rope would jam)
    if (ends.some((x) => x.d < x.e.min)) world.stopped = "a box reached the pulley";
  }
}

// Matter's friction is not physical: how hard a contact can grip depends on how far the bodies overlap, not on
// weight, so balls half-slide down ramps. Friction with drawn surfaces is applied here instead, from textbook
// models: a ball rolls without slipping, a box slides against kinetic friction mu*N and static friction holds it.
function surfaceFriction(world: World, dt: number) {
  world.friction.clear();
  if (!world.surfaces.length) return;
  const g = world.engine.gravity;
  for (const m of world.movers) {
    const b = m.body;
    const n = supportNormal(world, m);
    if (!n) continue;
    const t = { x: -n.y, y: n.x };
    // weight plus springs and pushes, in Matter force units
    const w = { x: b.mass * g.x * g.scale, y: b.mass * g.y * g.scale };
    for (const a of world.applied.get(b) ?? []) (w.x += a.f.x), (w.y += a.f.y);
    const along = w.x * t.x + w.y * t.y;
    const into = -(w.x * n.x + w.y * n.y); // N on a straight surface
    if (into <= 0) continue;
    const v = Matter.Body.getVelocity(b); // px per Matter base step
    const vt = v.x * t.x + v.y * t.y;
    const push = (f: number) => {
      Matter.Body.applyForce(b, b.position, { x: f * t.x, y: f * t.y });
      world.friction.set(b, { x: f * t.x, y: f * t.y });
    };
    if (m.radius) {
      // rolling without slipping: friction takes I/(I + m r^2) of the downhill pull (2/7 for a solid ball)
      const k = b.inertia / (b.inertia + b.mass * m.radius * m.radius);
      push(-k * along);
      Matter.Body.setAngularVelocity(b, (n.x * v.y - n.y * v.x) / m.radius);
    } else {
      const max = world.muBox * into;
      const stop = (b.mass * Math.abs(vt)) / (dt * BASE_DELTA); // force that would halt the sliding in one step
      const slow = Math.abs(vt) < 1e-3 || stop < max;
      if (slow && Math.abs(along) <= max) {
        // at rest or about to stop, and static friction can cancel the pull: the sliding stops
        Matter.Body.setVelocity(b, { x: v.x - vt * t.x, y: v.y - vt * t.y });
        push(-along);
      } else if (slow && Math.abs(vt) < 1e-3) push(-Math.sign(along) * max); // pulled harder than friction can hold: starts sliding
      else push(-Math.sign(vt) * max);
    }
  }
}

const BASE_DELTA = 1000 / 60; // Matter reports velocities per this many ms
const TOUCH = 1.5; // px: a body this close to a surface rests on it (Matter's own contacts flicker while rolling)

// the outward normal of the drawn surface a body rests on, or null if it touches none
export function supportNormal(world: World, m: Mover): Matter.Vector | null {
  const b = m.body;
  let best: Point | null = null;
  for (const s of world.surfaces) {
    const [ax, ay] = s.a;
    const dx = s.b[0] - ax;
    const dy = s.b[1] - ay;
    const L2 = dx * dx + dy * dy;
    // a ball touches at the foot of its center; a box at its corner nearest the surface
    const points = m.radius ? [b.position] : b.vertices;
    let gap = Infinity;
    for (const p of points) {
      const t = ((p.x - ax) * dx + (p.y - ay) * dy) / L2;
      if (t < 0 || t > 1) continue;
      gap = Math.min(gap, (p.x - ax - t * dx) * s.out[0] + (p.y - ay - t * dy) * s.out[1] - m.radius);
    }
    if (gap > TOUCH || gap < -m.radius - TOUCH) continue;
    if (!best || s.out[1] < best[1]) best = s.out; // the most upward-facing surface carries the weight
  }
  if (best) return { x: best[0], y: best[1] };
  // past the end of a drawn surface (resting on a ramp's corner, say): Matter's own contact
  for (const pair of world.engine.pairs.list as Matter.Pair[]) {
    if (!pair.isActive) continue;
    const [p, q] = [pair.bodyA.parent, pair.bodyB.parent];
    const other = p === b ? q : q === b ? p : null;
    if (!other?.isStatic) continue;
    const c = pair.collision;
    const at = c.supports[0] ?? b.position;
    let n = { x: c.normal.x, y: c.normal.y };
    if (n.x * (b.position.x - at.x) + n.y * (b.position.y - at.y) < 0) n = { x: -n.x, y: -n.y };
    if (!best || n.y < best[1]) best = [n.x, n.y];
  }
  return best && { x: best[0], y: best[1] };
}
