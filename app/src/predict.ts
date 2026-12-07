// Predict-then-run: pick a question the sketch can answer, then measure the answer from the simulation.
//
// Each template targets one well-documented misconception. Which answer is right is decided by what the simulation
// measures, never by the tutor model: the model only explains (see tutor.ts).
import { G, PX_PER_M, speedOf as speed, supportNormal, type BuildOptions, type Mover, type World } from "./physics";

export type TemplateId = "mass-ramp" | "mass-pendulum" | "force-motion";

export const MISCONCEPTIONS: Record<TemplateId, { name: string; physics: string }> = {
  "mass-ramp": {
    name: "Heavier objects fall or roll faster",
    physics: "Gravity's pull and the inertia it must overcome both grow with mass, so they cancel: every solid ball rolls down a slope with acceleration (5/7) g sin(theta), whatever its mass or size.",
  },
  "mass-pendulum": {
    name: "A pendulum's period depends on its mass",
    physics: "A pendulum's period depends on its string length (T = 2 pi sqrt(L/g) for small swings, a little longer for wide swings), not on the mass of the bob.",
  },
  "force-motion": {
    name: "A force is needed to keep an object moving",
    physics: "With no friction, nothing slows a moving object, so it keeps its speed with no force at all (Newton's first law). On a real floor friction is the force that slows it.",
  },
};

export interface Choice {
  id: "heavy" | "light" | "same" | "stops" | "steady" | "faster";
  text: string;
}

export interface Outcome {
  correct: Choice["id"];
  headline: string; // what happened, in one sentence, with measured numbers
  facts: string[]; // measured and given values, for the tutor and the results card
}

export interface Measure {
  step(world: World, ms: number): void;
  ready?(world: World): boolean; // the answer is known before the run ends
  result(world: World): Outcome | null;
}

export interface Question {
  template: TemplateId;
  prompt: string;
  note: string | null;
  choices: Choice[];
  options: BuildOptions;
  runMs: number;
  measure: () => Measure;
  retry?: { label: string; options: BuildOptions }; // a second run that shows the follow-up (a real floor)
}

const kgText = (m: Mover) => (m.kg != null ? `${+m.kg.toFixed(3)} kg` : m.massLabel ? m.massLabel : null);
const fmt = (v: number, d = 2) => (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(d));
const SAME = 0.03; // within 3% counts as the same

// questions are chosen on one world and measured on another (each run builds a fresh one): find bodies by shape id
const moverIn = (w: World, m: Mover) => w.movers.find((x) => x.shapeId === m.shapeId)!;

// Pick the question for a sketch, or null when none of the templates fits (the sketch still runs).
export function questionFor(world: World): Question | null {
  return rampQuestion(world) ?? pendulumQuestion(world) ?? pushQuestion(world);
}

// --- Heavier balls roll faster? ---------------------------------------------------------------------------
function rampQuestion(world: World): Question | null {
  const onRamp = world.movers.filter((m) => {
    if (!m.radius || m.hanging) return false;
    const n = supportNormal(world, m);
    return n && n.y > -0.995; // resting on a slope, not the level floor
  });
  if (onRamp.length < 2) return null;
  const [heavy, light] = [...onRamp].sort((a, b) => b.body.mass - a.body.mass);
  if (heavy.body.mass < light.body.mass * 1.1) return null;
  const known = kgText(heavy) && kgText(light);
  const name = (m: Mover, word: string) => (known ? `The ${word} ball (${kgText(m)})` : `The ${word === "heavier" ? "bigger" : "smaller"} ball`);
  return {
    template: "mass-ramp",
    prompt: "Both balls are let go at the same moment. Which one speeds up faster as it rolls down the ramp?",
    note: known ? null : "No masses are written on the sketch, so Sketch Lab treats the bigger ball as the heavier one (same material).",
    choices: [
      { id: "heavy", text: name(heavy, "heavier") },
      { id: "light", text: name(light, "lighter") },
      { id: "same", text: "They speed up at the same rate" },
    ],
    options: {},
    runMs: 9000,
    measure: () => {
      // speed against time while each ball is still on its slope; acceleration is the fitted slope
      const samples = new Map<Mover, [number, number][]>([[heavy, []], [light, []]]);
      const left = new Set<Mover>();
      return {
        step(w) {
          // both balls over the same stretch of time: sampling stops for both once either leaves its slope
          if (left.size) return;
          const now: [Mover, number][] = [];
          for (const m of [heavy, light]) {
            const live = moverIn(w, m);
            const n = supportNormal(w, live);
            if (!n || n.y <= -0.995) {
              if (w.t > 0.1) left.add(m);
              continue;
            }
            now.push([m, speed(live.body)]);
          }
          if (!left.size) for (const [m, v] of now) samples.get(m)!.push([w.t, v]);
        },
        ready: () => left.size > 0,
        result(w) {
          const a = [heavy, light].map((m) => slope(samples.get(m)!.filter(([t]) => t > 0.05)));
          if (a.some((x) => x == null)) return null;
          const [ah, al] = a as number[];
          const rel = (ah - al) / ((ah + al) / 2);
          const correct: Choice["id"] = Math.abs(rel) < SAME ? "same" : rel > 0 ? "heavy" : "light";
          const ramp = w.ramps[0];
          const theory = ramp ? (5 / 7) * G * Math.sin(ramp.angle) : null;
          const label = (m: Mover) => (known ? kgText(m) : m === heavy ? "bigger" : "smaller");
          return {
            correct,
            headline:
              correct === "same"
                ? `Both balls sped up at the same rate: ${fmt(ah)} m/s² (${label(heavy)}) and ${fmt(al)} m/s² (${label(light)}).`
                : `The ${correct === "heavy" ? label(heavy) : label(light)} ball sped up faster: ${fmt(ah)} vs ${fmt(al)} m/s².`,
            facts: [
              `masses: ${known ? `${kgText(heavy)} and ${kgText(light)}` : "not written; the bigger ball is treated as heavier"}`,
              `ball radii: ${fmt(heavy.radius / PX_PER_M)} m and ${fmt(light.radius / PX_PER_M)} m`,
              ramp ? `ramp angle: ${Math.round((ramp.angle * 180) / Math.PI)} degrees` : "ramp angle: unknown",
              `measured acceleration down the ramp: ${fmt(ah)} m/s² (${label(heavy)}), ${fmt(al)} m/s² (${label(light)})`,
              theory ? `textbook value for a solid ball rolling without slipping, (5/7) g sin(theta): ${fmt(theory)} m/s²` : "",
            ].filter(Boolean),
          };
        },
      };
    },
  };
}

// --- A pendulum's period depends on its mass? ---------------------------------------------------------------
function pendulumQuestion(world: World): Question | null {
  const pends = world.ropes.filter((r) => r.ends.length === 1).map((r) => ({ r, m: r.ends[0].mover, L: r.length / PX_PER_M }));
  if (pends.length < 2) return null;
  const [heavy, light] = [...pends].sort((a, b) => b.m.body.mass - a.m.body.mass);
  if (heavy.m.body.mass < light.m.body.mass * 1.1) return null;
  const known = kgText(heavy.m) && kgText(light.m);
  const lengthsDiffer = Math.abs(heavy.L - light.L) / Math.min(heavy.L, light.L) > 0.05;
  const Tmax = Math.max(...pends.map((p) => 2 * Math.PI * Math.sqrt(p.L / G)));
  const name = (p: typeof heavy, word: string) => (known ? `The ${word} one (${kgText(p.m)})` : `The ${word} one`);
  return {
    template: "mass-pendulum",
    prompt: "Both pendulums are let go at the same moment. Which one swings back and forth faster (less time per swing)?",
    note: lengthsDiffer ? `The strings are drawn at different lengths: ${fmt(heavy.L)} m for the heavier bob, ${fmt(light.L)} m for the lighter one.` : null,
    choices: [
      { id: "heavy", text: name(heavy, "heavier") },
      { id: "light", text: name(light, "lighter") },
      { id: "same", text: "Both take the same time" },
    ],
    options: {},
    runMs: Math.max(9000, 2.4 * Tmax * 1000),
    measure: () => {
      // period from successive turning points of each pendulum's swing angle
      const track = [heavy, light].map((p) => ({ p, last: NaN, dir: 0, turns: [] as number[], amp: 0 }));
      return {
        step(w) {
          for (const k of track) {
            const o = k.p.r.ends[0].over;
            const b = moverIn(w, k.p.m).body;
            const a = Math.atan2(b.position.x - o[0], b.position.y - o[1]);
            k.amp = Math.max(k.amp, Math.abs(a));
            const d = Math.sign(a - k.last);
            if (k.dir && d && d !== k.dir) k.turns.push(w.t);
            if (d) k.dir = d;
            k.last = a;
          }
        },
        ready: () => track.every((k) => k.turns.length >= 5),
        result() {
          const T = track.map((k) => (k.turns.length >= 3 ? (2 * (k.turns[k.turns.length - 1] - k.turns[0])) / (k.turns.length - 1) : null));
          if (T.some((x) => x == null)) return null;
          const [Th, Tl] = T as number[];
          const rel = (Th - Tl) / ((Th + Tl) / 2);
          const correct: Choice["id"] = Math.abs(rel) < SAME ? "same" : rel < 0 ? "heavy" : "light";
          const label = (p: typeof heavy) => (known ? kgText(p.m) : p === heavy ? "heavier" : "lighter");
          const small = (L: number) => 2 * Math.PI * Math.sqrt(L / G);
          return {
            correct,
            headline:
              correct === "same"
                ? `Both pendulums took the same time per swing: ${fmt(Th)} s (${label(heavy)}) and ${fmt(Tl)} s (${label(light)}).`
                : `The ${correct === "heavy" ? label(heavy) : label(light)} pendulum swung faster: ${fmt(Math.min(Th, Tl))} s per swing vs ${fmt(Math.max(Th, Tl))} s.`,
            facts: [
              `bob masses: ${known ? `${kgText(heavy.m)} and ${kgText(light.m)}` : "not written"}`,
              `string lengths as drawn: ${fmt(heavy.L)} m (${label(heavy)}) and ${fmt(light.L)} m (${label(light)})`,
              `release angles: ${Math.round((track[0].amp * 180) / Math.PI)} and ${Math.round((track[1].amp * 180) / Math.PI)} degrees from vertical`,
              `measured period: ${fmt(Th)} s (${label(heavy)}), ${fmt(Tl)} s (${label(light)})`,
              `small-swing formula 2 pi sqrt(L/g): ${fmt(small(heavy.L))} s and ${fmt(small(light.L))} s (wider swings take slightly longer)`,
            ],
          };
        },
      };
    },
  };
}

// --- Does a moving object need a force to keep moving? --------------------------------------------------------
const PUSH_S = 0.5;
function pushQuestion(world: World): Question | null {
  if (!world.floor || world.ramps.length) return null;
  const box = world.movers.find((m) => !m.radius && !m.hanging && !world.springs.some((s) => s.mover === m) && supportNormal(world, m)?.y === -1);
  if (!box) return null;
  // push toward the side with more drawn floor, at a speed that stays in view for the run
  const xs = world.lines.flatMap((l) => l.seg.map((p) => p[0]));
  const room = [box.body.position.x - Math.min(...xs), Math.max(...xs) - box.body.position.x];
  const dir = room[1] >= room[0] ? 1 : -1;
  const RUN = 4; // s
  const v = Math.min(1.5, Math.max(0.5, Math.max(...room) / PX_PER_M / (RUN - PUSH_S / 2) * 0.9)); // m/s after the push
  const force = (box.body.mass * v) / PUSH_S;
  const push = { shapeId: box.shapeId, force: [dir * force, 0] as [number, number], seconds: PUSH_S };
  const measure = (): Measure => {
    let atEnd: number | null = null;
    const after: [number, number][] = [];
    return {
      step(w) {
        if (w.t >= PUSH_S + 0.15) {
          const v = speed(moverIn(w, box).body);
          atEnd ??= v;
          after.push([w.t, v]);
        }
      },
      result(w) {
        if (atEnd == null || after.length < 10) return null;
        const last = after[after.length - 1][1];
        const a = slope(after) ?? 0;
        const correct: Choice["id"] = last < 0.05 ? "stops" : Math.abs(a) < 0.03 ? "steady" : a > 0 ? "faster" : "stops";
        const ice = w.muBox === 0;
        return {
          correct,
          headline:
            correct === "steady"
              ? `After the push ended, the box kept moving at ${fmt(atEnd)} m/s, the same speed ${fmt(after[after.length - 1][0] - after[0][0], 1)} s later.`
              : correct === "stops"
                ? `After the push ended, the box slowed from ${fmt(atEnd)} m/s to ${fmt(last)} m/s.`
                : `After the push ended, the box sped up from ${fmt(atEnd)} m/s to ${fmt(last)} m/s.`,
          facts: [
            `floor: ${ice ? "frictionless (ice)" : `friction coefficient ${w.muBox}`}`,
            `push by Sketch Lab: ${fmt(Math.abs(w.kicks[0]?.force[0] ?? force))} N for ${PUSH_S} s`,
            `speed when the push ended: ${fmt(atEnd)} m/s; speed at the end of the run: ${fmt(last)} m/s`,
            `measured acceleration after the push: ${fmt(a)} m/s²`,
          ],
        };
      },
    };
  };
  return {
    template: "force-motion",
    prompt: "Sketch Lab will give the box one short push, then let go. The floor is frictionless, like ice. What does the box do after the push ends?",
    note: null,
    choices: [
      { id: "stops", text: "It slows down and stops" },
      { id: "steady", text: "It keeps moving at the same speed" },
      { id: "faster", text: "It keeps speeding up" },
    ],
    options: { muBox: 0, push },
    runMs: RUN * 1000,
    measure,
    // on a real floor the push must also beat friction to reach the same speed
    retry: { label: "Now try a real floor (friction μ = 0.3)", options: { muBox: 0.3, push: { ...push, force: [dir * (force + 0.3 * box.body.mass * G), 0] } } },
  };
}

// least-squares slope of y against t
function slope(pts: [number, number][]): number | null {
  if (pts.length < 5) return null;
  const n = pts.length;
  const mt = pts.reduce((s, p) => s + p[0], 0) / n;
  const my = pts.reduce((s, p) => s + p[1], 0) / n;
  let num = 0, den = 0;
  for (const [t, y] of pts) (num += (t - mt) * (y - my)), (den += (t - mt) ** 2);
  return den > 0 ? num / den : null;
}
