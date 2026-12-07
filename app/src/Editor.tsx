// Correction screen: shows exactly what the parser read on the flattened page and lets the student fix it before
// anything is simulated. Drag a shape to move it, drag its corner handles to resize, drag a ramp's end dots to change
// its slope; change a type, edit a written mass, delete a shape or add a missing one.
import { Plus, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Point, Scene, Shape, ShapeType } from "./scene";

const TYPES: ShapeType[] = ["ball", "box", "ramp", "ground", "anchor", "rope", "pulley", "spring"];
const LOW_CONFIDENCE = 0.7;

const TYPE_COLOR: Record<ShapeType, string> = {
  ball: "#dc2626",
  box: "#ea580c",
  ramp: "#2563eb",
  ground: "#475569",
  anchor: "#475569",
  rope: "#0e7490",
  pulley: "#7c3aed",
  spring: "#0e7490",
};

interface Props {
  image: string; // object URL or path of the flattened page
  size: [number, number]; // page px
  scene: Scene;
  original: Scene; // the parser's reading, for "undo all"
  onChange: (scene: Scene) => void;
}

type Drag =
  | { kind: "move"; id: string; start: Point; bbox: Shape["bbox"]; incline: Shape["incline"] }
  | { kind: "corner"; id: string; corner: number; bbox: Shape["bbox"] }
  | { kind: "end"; id: string; end: 0 | 1 };

export default function Editor({ image, size, scene, original, onChange }: Props) {
  const [W, H] = size;
  const svgRef = useRef<SVGSVGElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const sel = scene.shapes.find((s) => s.id === selected) ?? null;

  // frame the drawing, with room around it to add shapes
  const view = useMemo(() => {
    const xs = original.shapes.flatMap((s) => [s.bbox[0] * W, s.bbox[2] * W]);
    const ys = original.shapes.flatMap((s) => [s.bbox[1] * H, s.bbox[3] * H]);
    if (!xs.length) return [0, 0, W, H];
    const m = 0.12 * W;
    const x0 = Math.max(0, Math.min(...xs) - m);
    const y0 = Math.max(0, Math.min(...ys) - m);
    return [x0, y0, Math.min(W, Math.max(...xs) + m) - x0, Math.min(H, Math.max(...ys) + m) - y0];
  }, [original, W, H]);

  const update = (id: string, f: (s: Shape) => Shape) => onChange({ ...scene, shapes: scene.shapes.map((s) => (s.id === id ? f(s) : s)) });

  const toPage = (e: { clientX: number; clientY: number }): Point => {
    const svg = svgRef.current!;
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return [p.x / W, p.y / H];
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = toPage(e);
    if (d.kind === "move") {
      const dx = x - d.start[0];
      const dy = y - d.start[1];
      update(d.id, (s) => ({
        ...s,
        bbox: [d.bbox[0] + dx, d.bbox[1] + dy, d.bbox[2] + dx, d.bbox[3] + dy],
        incline: d.incline ? (d.incline.map(([px, py]) => [px + dx, py + dy]) as [Point, Point]) : null,
      }));
    } else if (d.kind === "corner") {
      const b = [...d.bbox] as Shape["bbox"];
      if (d.corner === 0 || d.corner === 3) b[0] = x;
      else b[2] = x;
      if (d.corner === 0 || d.corner === 1) b[1] = y;
      else b[3] = y;
      update(d.id, (s) => ({ ...s, bbox: [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])] }));
    } else {
      update(d.id, (s) => {
        const inc = [...(s.incline ?? defaultIncline(s.bbox))] as [Point, Point];
        inc[d.end] = [x, y];
        const xs = [inc[0][0], inc[1][0]];
        const ys = [inc[0][1], inc[1][1]];
        return { ...s, incline: inc, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
      });
    }
  };

  const start = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = d;
    setSelected(d.id);
  };

  const add = (type: ShapeType) => {
    const n = scene.shapes.filter((s) => s.type === type).length + 1;
    let id = `${type}${n}`;
    while (scene.shapes.some((s) => s.id === id)) id += "b";
    const cx = (view[0] + view[2] / 2) / W;
    const cy = (view[1] + view[3] / 2) / H;
    const sizeFor: Record<ShapeType, [number, number]> = {
      ball: [0.06, 0.045], box: [0.08, 0.05], ramp: [0.3, 0.13], ground: [0.4, 0.01], anchor: [0.3, 0.01],
      rope: [0.01, 0.12], pulley: [0.06, 0.045], spring: [0.04, 0.1],
    };
    const [sw, sh] = sizeFor[type];
    const bbox: Shape["bbox"] = [cx - sw / 2, cy - sh / 2, cx + sw / 2, cy + sh / 2];
    const shape: Shape = { id, type, bbox, confidence: null, incline: type === "ramp" ? defaultIncline(bbox) : null, annotation: null };
    onChange({ ...scene, shapes: [...scene.shapes, shape] });
    setSelected(id);
  };

  const remove = (id: string) => {
    onChange({ ...scene, shapes: scene.shapes.filter((s) => s.id !== id), connections: scene.connections.filter((c) => c.from !== id && c.to !== id) });
    setSelected(null);
  };

  const retype = (id: string, type: ShapeType) =>
    update(id, (s) => ({ ...s, type, incline: type === "ramp" ? s.incline ?? defaultIncline(s.bbox) : null, confidence: null }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selected || (e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "SELECT") return;
      if (e.key === "Delete" || e.key === "Backspace") remove(selected);
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const unsure = scene.shapes.filter((s) => s.confidence != null && s.confidence < LOW_CONFIDENCE);
  const stroke = Math.max(W, H) / 400;

  return (
    <div className="editor">
      <div className="editor-canvas">
        <svg
          ref={svgRef}
          viewBox={view.join(" ")}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          onPointerDown={() => setSelected(null)}
          role="application"
          aria-label="The sketch with the shapes Sketch Lab read. Drag to fix them."
        >
          <image href={image} x={0} y={0} width={W} height={H} />
          <rect x={view[0]} y={view[1]} width={view[2]} height={view[3]} fill="rgba(255,253,247,0.25)" />
          {scene.shapes.map((s) => (
            <ShapeMark key={s.id} s={s} W={W} H={H} stroke={stroke} selected={s.id === selected} onStart={start} />
          ))}
        </svg>
        <p className="hint">Drag a shape to move it, drag the white dots to resize it or change a ramp's slope.</p>
      </div>

      <aside className="editor-panel">
        <h2>Check what Sketch Lab read</h2>
        <p className="muted">
          Gemini read {original.shapes.length} shape{original.shapes.length === 1 ? "" : "s"} from your page. Fix anything that is wrong before running: the simulation uses exactly what is listed here.
        </p>
        {unsure.length > 0 && (
          <p className="warn">
            Not sure about: {unsure.map((s) => s.id).join(", ")}. Please check {unsure.length === 1 ? "it" : "them"}.
          </p>
        )}
        <ul className="shape-list">
          {scene.shapes.map((s) => (
            <li key={s.id} className={s.id === selected ? "sel" : ""} onClick={() => setSelected(s.id)}>
              <span className="dot" style={{ background: TYPE_COLOR[s.type] }} />
              <span className="sid">{s.id}</span>
              <select value={s.type} onChange={(e) => retype(s.id, e.target.value as ShapeType)} aria-label={`Type of ${s.id}`}>
                {TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              {(s.type === "ball" || s.type === "box") && (
                <input
                  className="mass"
                  placeholder="mass"
                  value={s.annotation ?? ""}
                  onChange={(e) => update(s.id, (x) => ({ ...x, annotation: e.target.value || null }))}
                  aria-label={`Mass of ${s.id}, for example 2 kg`}
                />
              )}
              {s.confidence != null && s.confidence < LOW_CONFIDENCE && <span className="badge">check</span>}
              <button className="icon" onClick={() => remove(s.id)} aria-label={`Delete ${s.id}`} title="Delete">
                <X size={15} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <div className="add">
          <span className="add-label">Add a missing shape</span>
          {TYPES.map((t) => (
            <button key={t} onClick={() => add(t)}>
              <Plus size={13} aria-hidden />
              {t}
            </button>
          ))}
        </div>
        {sel && <p className="muted small">Selected: {sel.id}. Press Delete to remove it.</p>}
        <button className="link" onClick={() => onChange(original)}>
          <RotateCcw size={14} aria-hidden />
          Undo all changes
        </button>
      </aside>
    </div>
  );
}

const defaultIncline = (b: Shape["bbox"]): [Point, Point] => [
  [b[0], b[1]],
  [b[2], b[3]],
];

function ShapeMark({ s, W, H, stroke, selected, onStart }: { s: Shape; W: number; H: number; stroke: number; selected: boolean; onStart: (e: React.PointerEvent, d: Drag) => void }) {
  const [x0, y0, x1, y1] = [s.bbox[0] * W, s.bbox[1] * H, s.bbox[2] * W, s.bbox[3] * H];
  const color = TYPE_COLOR[s.type];
  const unsure = s.confidence != null && s.confidence < LOW_CONFIDENCE;
  const move = (e: React.PointerEvent) => {
    const svg = (e.currentTarget as SVGElement).ownerSVGElement!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    onStart(e, { kind: "move", id: s.id, start: [p.x / W, p.y / H], bbox: s.bbox, incline: s.incline });
  };
  const common = { stroke: color, strokeWidth: stroke * (selected ? 1.6 : 1), fill: `${color}1a`, onPointerDown: move, style: { cursor: "move" } };
  const r = stroke * 3.2;
  const handle = (x: number, y: number, key: string, d: Drag) => (
    <circle key={key} cx={x} cy={y} r={r} fill="#fff" stroke={color} strokeWidth={stroke} style={{ cursor: "grab" }} onPointerDown={(e) => onStart(e, d)} />
  );
  let body: React.ReactNode;
  if (s.type === "ball" || s.type === "pulley") body = <ellipse cx={(x0 + x1) / 2} cy={(y0 + y1) / 2} rx={(x1 - x0) / 2} ry={(y1 - y0) / 2} {...common} />;
  else if (s.type === "ramp" && s.incline) {
    const [[ax, ay], [bx, by]] = s.incline.map(([x, y]) => [x * W, y * H]);
    const [hx, hy, lx, ly] = ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay];
    body = <polygon points={`${hx},${hy} ${lx},${ly} ${hx},${ly}`} {...common} />;
  } else body = <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} strokeDasharray={s.type === "rope" || s.type === "spring" ? `${stroke * 3} ${stroke * 2}` : undefined} {...common} />;
  const fontSize = stroke * 5.5;
  return (
    <g className={unsure ? "unsure" : ""}>
      {body}
      <text x={x0} y={y0 - stroke * 3} fontSize={fontSize} fill={unsure ? "#b45309" : color} fontWeight={600} paintOrder="stroke" stroke="rgba(255,253,247,0.9)" strokeWidth={stroke * 2.5} style={{ pointerEvents: "none" }}>
        {s.id}
        {s.annotation ? ` · ${s.annotation}` : ""}
        {unsure ? " ?" : ""}
      </text>
      {selected &&
        (s.type === "ramp" && s.incline
          ? s.incline.map(([x, y], i) => handle(x * W, y * H, `e${i}`, { kind: "end", id: s.id, end: i as 0 | 1 }))
          : [
              [x0, y0],
              [x1, y0],
              [x1, y1],
              [x0, y1],
            ].map(([x, y], i) => handle(x, y, `c${i}`, { kind: "corner", id: s.id, corner: i, bbox: s.bbox })))}
    </g>
  );
}
