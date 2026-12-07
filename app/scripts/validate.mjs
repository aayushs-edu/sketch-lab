// Check the simulation against textbook physics on the real sample sketches, in headless Chrome.
//   npm run validate            (CHROME=/path/to/chrome if it is not in the default macOS location)
// Prints a Markdown table; the README's physics table comes from this script.
import { createServer } from "vite";
import { chromium } from "playwright-core";

const server = await createServer({ server: { port: 0 }, logLevel: "error" });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("pageerror:", e.message));
await page.goto(url);

const rows = await page.evaluate(async () => {
  const { buildWorld, step, speedOf, G, PX_PER_M } = await import("/src/physics.ts");
  const speed = speedOf;
  const { inkOf } = await import("/src/Stage.tsx");
  const { loadSample } = await import("/src/scene.ts");
  const SUB = 1000 / 120;
  const load = async (id, opts) => {
    const s = await loadSample(id);
    return buildWorld(s.scene, s.flat.width, s.flat.height, inkOf(s), opts);
  };
  const slope = (pts) => {
    const n = pts.length, mt = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
    let a = 0, b = 0;
    for (const [t, y] of pts) (a += (t - mt) * (y - my)), (b += (t - mt) ** 2);
    return a / b;
  };
  // complete elliptic integral of the first kind, by the arithmetic-geometric mean: exact pendulum period
  const exactPeriod = (L, th0) => {
    let a = 1, g = Math.cos(th0 / 2);
    for (let i = 0; i < 30; i++) [a, g] = [(a + g) / 2, Math.sqrt(a * g)];
    return (2 * Math.PI * Math.sqrt(L / G)) / a;
  };
  const out = [];
  const row = (sketch, what, sim, theory, unit, formula) => out.push({ sketch, what, sim, theory, unit, formula, err: (sim / theory - 1) * 100 });

  // balls rolling down ramps: speed gained per second while on the ramp
  for (const id of ["test_4404", "dev_4391", "test_4392"]) {
    const w = await load(id);
    const ramp = w.ramps[0];
    const balls = w.movers.filter((m) => m.radius);
    const pts = new Map(balls.map((m) => [m, []]));
    while (w.t < 0.5) {
      step(w, SUB);
      if (w.t > 0.1) for (const m of balls) pts.get(m).push([w.t, speed(m.body)]);
    }
    for (const m of balls)
      row(id, `${m.shapeId}${m.kg ? ` (${m.kg} kg)` : ""} rolling down a ${Math.round((ramp.angle * 180) / Math.PI)}° ramp`, slope(pts.get(m)), (5 / 7) * G * Math.sin(ramp.angle), "m/s²", "(5/7) g sin θ");
  }
  // pendulums: period from turning points, against the exact large-swing period
  for (const id of ["dev_4394", "test_4403"]) {
    const w = await load(id);
    const tr = w.ropes.map((r) => ({ r, last: NaN, dir: 0, turns: [], th0: 0 }));
    for (const k of tr) {
      const m = k.r.ends[0].mover, o = k.r.ends[0].over;
      k.ang = () => Math.atan2(m.body.position.x - o[0], m.body.position.y - o[1]);
      k.th0 = Math.abs(k.ang());
    }
    while (w.t < 15) {
      step(w, SUB);
      for (const k of tr) {
        const a = k.ang(), d = Math.sign(a - k.last);
        if (k.dir && d && d !== k.dir) k.turns.push(w.t);
        if (d) k.dir = d;
        k.last = a;
      }
    }
    for (const k of tr) {
      const T = (2 * (k.turns.at(-1) - k.turns[0])) / (k.turns.length - 1);
      const L = k.r.length / PX_PER_M;
      row(id, `${k.r.ends[0].mover.shapeId} (${k.r.ends[0].mover.kg} kg) pendulum, L = ${L.toFixed(2)} m, released at ${Math.round((k.th0 * 180) / Math.PI)}°`, T, exactPeriod(L, k.th0), "s", "exact period, 2π√(L/g) · 2/π · K");
    }
  }
  // Atwood machine
  {
    const w = await load("dev_4395");
    const [a, b] = w.movers;
    while (w.t < 0.6) step(w, SUB);
    row("dev_4395", `pulley, masses 2M and M (M = 1 kg)`, speed(a.body) / w.t, (G * (a.body.mass - b.body.mass)) / (a.body.mass + b.body.mass), "m/s²", "g (m₁ − m₂)/(m₁ + m₂)");
  }
  // box on a ramp tied over a pulley to a hanging box (kinetic friction mu = 0.3 on the slope)
  for (const id of ["test_4398", "test_4399"]) {
    const w = await load(id);
    const onRamp = w.movers.find((m) => m.onRamp), hung = w.movers.find((m) => m.hanging);
    const th = Math.abs(onRamp.angle0);
    // the drawn rope may leave the box at a small angle alpha to the slope: include it (alpha = 0 gives the
    // textbook g (m1 - m2 (sin + mu cos)) / (m1 + m2))
    const end = w.ropes[0].ends.find((e) => e.mover === onRamp);
    const A = [onRamp.body.position.x + Math.cos(onRamp.angle0) * end.local[0], onRamp.body.position.y + Math.sin(onRamp.angle0) * end.local[0]];
    const rope = Math.atan2(end.over[1] - A[1], end.over[0] - A[0]);
    const slopeDir = end.over[0] > A[0] ? onRamp.angle0 : onRamp.angle0 + Math.PI;
    const alpha = Math.atan2(Math.sin(rope - slopeDir), Math.cos(rope - slopeDir));
    while (w.t < 0.3) step(w, SUB);
    const a = speedOf(hung.body) / w.t;
    // sa > 0 when the rope lifts the box off the slope (less normal force, less friction)
    const out = onRamp.onRamp.out;
    const sa = Math.cos(rope) * out[0] + Math.sin(rope) * out[1];
    const mh = hung.body.mass, mr = onRamp.body.mass, c = Math.cos(alpha), mu = 0.3;
    const ar = ((c + mu * sa) * mh * G - mr * G * (Math.sin(th) + mu * Math.cos(th))) / (mr + (c + mu * sa) * c * mh);
    row(id, `box on a ${Math.round((th * 180) / Math.PI)}° ramp pulled over a pulley by a hanging box, rope ${(Math.asin(sa) * 180 / Math.PI).toFixed(1)}° off the slope`, a, c * ar, "m/s²", "Newton's 2nd law, μ = 0.3");
  }
  // springs: vertical oscillation period
  for (const id of ["test_4400", "dev_4396", "test_4401"]) {
    const w = await load(id);
    const m = w.movers.find((x) => x.hanging);
    const k = w.springs.filter((s) => s.mover === m).reduce((s, x) => s + x.k, 0);
    let last = m.body.position.y, dir = 0;
    const turns = [];
    while (w.t < 8) {
      step(w, SUB);
      const y = m.body.position.y, d = Math.sign(y - last);
      if (dir && d && d !== dir) turns.push(w.t);
      if (d) dir = d;
      last = y;
    }
    const T = (2 * (turns.at(-1) - turns[0])) / (turns.length - 1);
    const n = w.springs.filter((s) => s.mover === m).length;
    row(id, `box on ${n === 1 && w.springs.find((s) => s.mover === m).k < w.springK ? "two springs in a row" : n === 2 ? "two springs side by side" : "one spring"}`, T, 2 * Math.PI * Math.sqrt(m.body.mass / k), "s", "2π√(m/k)");
  }
  // box pushed on ice keeps its speed; on a real floor, slows at mu g
  {
    const push = (mu) => load("test_4397", { muBox: mu, push: { shapeId: "box1", force: [mu ? 5.05 : 2.11, 0], seconds: 0.5 } });
    const w = await push(0);
    const pts = [];
    while (w.t < 3) {
      step(w, SUB);
      if (w.t > 0.7) pts.push([w.t, speed(w.movers[0].body)]);
    }
    out.push({ sketch: "test_4397", what: "box on ice after the push: change in speed", sim: slope(pts), theory: 0, unit: "m/s²", formula: "0 (Newton's first law)", err: null });
    const f = await push(0.3);
    const fp = [];
    while (f.t < 0.75) {
      step(f, SUB);
      if (f.t > 0.55) fp.push([f.t, speed(f.movers[0].body)]);
    }
    row("test_4397", "box sliding on a floor with μ = 0.3: deceleration", -slope(fp), 0.3 * G, "m/s²", "μ g");
  }
  return out;
});

console.log("| Sketch | Setup | Simulated | Textbook | Formula | Difference |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const r of rows)
  console.log(`| ${r.sketch} | ${r.what} | ${r.sim.toFixed(3)} ${r.unit} | ${r.theory.toFixed(3)} ${r.unit} | ${r.formula} | ${r.err == null ? "–" : `${r.err >= 0 ? "+" : ""}${r.err.toFixed(2)}%`} |`);
const worst = Math.max(...rows.filter((r) => r.err != null).map((r) => Math.abs(r.err)));
console.log(`\nLargest difference: ${worst.toFixed(2)}%`);
await browser.close();
await server.close();
