// First screen: take or upload a photo of a sketch, use the webcam, or try one of the real sample sketches.
import { Camera, Lock, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { loadSample, type Sample } from "./scene";
import Stage from "./Stage";

// c: center of the drawing and its extent, as fractions of the page width/height, to crop the thumbnail
export const SAMPLES = [
  { id: "test_4404", label: "Ball rolls into a box", c: [0.52, 0.39, 0.64] },
  { id: "test_4392", label: "Two balls, 2 kg and 1 kg", c: [0.53, 0.33, 0.66] },
  { id: "dev_4394", label: "Pendulums, 2 kg and 4 kg", c: [0.41, 0.52, 0.94] },
  { id: "test_4397", label: "Box on the floor", c: [0.42, 0.27, 0.55] },
  { id: "dev_4395", label: "Pulley, 2M and M", c: [0.48, 0.34, 0.45] },
  { id: "test_4400", label: "Springs", c: [0.52, 0.46, 0.89] },
  { id: "test_4403", label: "Pendulums, 2 kg and 1 kg", c: [0.45, 0.46, 0.79] },
  { id: "test_4398", label: "Box on a ramp, over a pulley", c: [0.48, 0.27, 0.63] },
  { id: "dev_4391", label: "Ball, wedge and box", c: [0.53, 0.36, 0.65] },
];

interface Props {
  onPhoto: (file: Blob) => void;
  onSample: (id: string) => void;
  error: string | null;
}

export default function Start({ onPhoto, onSample, error }: Props) {
  const [webcam, setWebcam] = useState(false);
  return (
    <div className="start">
      <section className="hero">
        <div className="hero-copy">
          <h1>Draw a physics problem. Predict. Watch your drawing move.</h1>
          <p className="lede">
            Sketch a ramp, balls, boxes, pendulums, a pulley or springs on paper. Sketch Lab reads your drawing, asks you what will happen, then makes the pencil
            strokes themselves move with real physics, with the forces drawn on.
          </p>
          <div className="row big">
            <label className="button primary">
              <Upload size={18} aria-hidden />
              Take or upload a photo
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && onPhoto(e.target.files[0])} />
            </label>
            <button onClick={() => setWebcam(true)}>
              <Camera size={18} aria-hidden />
              Use the webcam
            </button>
          </div>
          {error && <p className="error">{error}</p>}
          <ul className="tips">
            <li>Dark pencil or pen on plain or lined paper.</li>
            <li>Whole sheet in the frame, on a darker table, without hard shadows.</li>
            <li>Write masses next to objects (“2 kg”) to see force values.</li>
            <li>Shapes it knows: ramp, ball, box, ground, ceiling or wall, rope, pulley, spring.</li>
          </ul>
        </div>
        <Demo />
      </section>

      <section className="samples">
        <h2>Or try a real student sketch</h2>
        <p className="muted">Real phone photos, read by Gemini when we tested the app. You will see exactly what it read, and can fix it.</p>
        <div className="grid">
          {SAMPLES.map((s) => (
            <button key={s.id} className="sample" onClick={() => onSample(s.id)}>
              <span className="thumb">
                <img src={`${import.meta.env.BASE_URL}samples/${s.id}/flat.jpg`} alt="" loading="lazy" style={thumbStyle(s.c)} />
              </span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>
        <p className="privacy">
          <Lock size={14} aria-hidden />
          <span>
            Your photo is flattened in your browser, and only the flattened page is sent to Google's Gemini API to read the shapes. Sketch Lab does not store photos;
            they are gone when you close this tab. Google may use what is sent to its free Gemini API tier to improve its products, so do not photograph anything
            private.
          </span>
        </p>
      </section>
      {webcam && <Webcam onClose={() => setWebcam(false)} onShot={(b) => (setWebcam(false), onPhoto(b))} />}
    </div>
  );
}

// A real sample sketch running live, on a loop: the first thing a visitor sees is what the app does.
function Demo() {
  const [sample, setSample] = useState<Sample | null>(null);
  const [runId, setRunId] = useState(0);
  useEffect(() => {
    let timer = 0;
    loadSample("test_4404")
      .then((s) => {
        setSample(s);
        timer = window.setTimeout(() => setRunId(1), 900);
      })
      .catch(() => {}); // the demo is decoration; the page works without it
    return () => clearTimeout(timer);
  }, []);
  const again = () => window.setTimeout(() => setRunId((n) => n + 1), 2200);
  return (
    <figure className="demo">
      <div className="demo-stage">{sample && <Stage sample={sample} runId={runId} showBodies={false} showVectors={false} runMs={3600} onDone={again} />}</div>
      <figcaption>A real student sketch, running live in Sketch Lab.</figcaption>
    </figure>
  );
}

function Webcam({ onClose, onShot }: { onClose: () => void; onShot: (b: Blob) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } } })
      .then((s) => {
        stream = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch(() => setErr("Could not open a camera. Allow camera access, or upload a photo instead."));
    if (!navigator.mediaDevices) setErr("This browser cannot open a camera here. Upload a photo instead.");
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);
  const shoot = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob((b) => b && onShot(b), "image/jpeg", 0.95);
  };
  return (
    <div className="modal" role="dialog" aria-label="Webcam">
      <div className="modal-body">
        {err ? <p className="error">{err}</p> : <video ref={video} autoPlay playsInline muted />}
        <p className="muted small">Hold the whole sheet in view, flat and still.</p>
        <div className="row">
          <button className="primary" onClick={shoot} disabled={!!err}>
            Take picture
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// pages are 3:4 portrait, thumbnails 4:3: zoom so the drawing fills the frame (ext: the drawing's size as a
// fraction of the page width, or of its height times 16/9, whichever is larger)
function thumbStyle([cx, cy, ext]: number[]): React.CSSProperties {
  const k = Math.max(1, 1 / (ext * 1.1)); // never narrower than the frame
  const h = k * (16 / 9) * 100; // image height as a percentage of the frame's height
  const clamp = (v: number, size: number) => Math.min(0, Math.max(100 - size, v)); // keep the frame covered
  return { width: `${k * 100}%`, left: `${clamp(50 - cx * k * 100, k * 100)}%`, top: `${clamp(50 - cy * h, h)}%` };
}
