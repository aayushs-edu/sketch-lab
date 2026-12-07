// Page corners: show where Sketch Lab found the sheet in the photo and let the student drag the corners before the
// page is flattened. Detection misses or is imprecise on some photos (see the feasibility README), so it is never
// trusted blindly.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Quad } from "./capture/page";
import type { Point } from "./scene";

interface Props {
  photo: ImageData;
  found: Quad | null;
  busy: string | null; // progress message while reading
  onRead: (quad: Quad | null) => void;
  onBack: () => void;
}

export default function Corners({ photo, found, busy, onRead, onBack }: Props) {
  const { width: W, height: H } = photo;
  const url = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    c.getContext("2d")!.putImageData(photo, 0, 0);
    return c.toDataURL("image/jpeg", 0.9);
  }, [photo, W, H]);
  const inset = 0.04;
  const full: Quad = [
    [W * inset, H * inset],
    [W * (1 - inset), H * inset],
    [W * (1 - inset), H * (1 - inset)],
    [W * inset, H * (1 - inset)],
  ];
  const [quad, setQuad] = useState<Quad>(found ?? full);
  const [moved, setMoved] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  useEffect(() => setQuad(found ?? full), [found]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (e: React.PointerEvent) => {
    if (drag.current == null) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    const q = [...quad] as Quad;
    q[drag.current] = [Math.max(0, Math.min(W, p.x)), Math.max(0, Math.min(H, p.y))] as Point;
    setQuad(q);
    setMoved(true);
  };
  const r = Math.max(W, H) / 80;

  return (
    <div className="corners">
      <div className="corners-canvas">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} onPointerMove={move} onPointerUp={() => (drag.current = null)}>
          <image href={url} width={W} height={H} />
          <path d={`M0 0H${W}V${H}H0Z M${quad.map((p) => p.join(" ")).join(" L")} Z`} fill="rgba(20,20,20,0.45)" fillRule="evenodd" />
          <polygon points={quad.map((p) => p.join(",")).join(" ")} fill="none" stroke="#1f4fd1" strokeWidth={r / 3} />
          {quad.map(([x, y], i) => (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={r}
              fill="#fff"
              stroke="#1f4fd1"
              strokeWidth={r / 3}
              style={{ cursor: "grab", touchAction: "none" }}
              onPointerDown={(e) => {
                (e.target as Element).setPointerCapture(e.pointerId);
                drag.current = i;
              }}
            />
          ))}
        </svg>
      </div>
      <aside className="corners-panel">
        <h2>Is this your page?</h2>
        <p className="muted">
          {found
            ? "Sketch Lab found the sheet's corners. Drag a corner if it is off; the page inside is straightened before reading."
            : "Sketch Lab could not find the sheet's edges (this happens when the page fills the photo). Drag the corners onto the page, or use the whole photo."}
        </p>
        {busy ? (
          <p className="status">{busy}</p>
        ) : (
          <div className="col">
            <button className="primary" onClick={() => onRead(found || moved ? quad : null)}>
              Read my sketch
            </button>
            {(found || moved) && <button onClick={() => onRead(null)}>Use the whole photo instead</button>}
            <button className="link" onClick={onBack}>
              Back
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
