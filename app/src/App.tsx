import { Github } from "lucide-react";
import { useEffect, useState } from "react";
import { parseScene } from "./capture/api";
import { detectPage, flattenPage, loadPhoto, type Quad } from "./capture/page";
import Corners from "./Corners";
import Editor from "./Editor";
import Lab from "./Lab";
import { loadSample, type Sample, type Scene } from "./scene";
import Start from "./Start";

type Screen =
  | { name: "start" }
  | { name: "corners"; photo: ImageData; found: Quad | null }
  | { name: "check"; sample: Sample; original: Scene; image: string }
  | { name: "lab"; sample: Sample; original: Scene; image: string };

const params = new URLSearchParams(location.search);
const STEPS = ["Capture", "Check", "Predict and watch"];

function toUrl(img: ImageData) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(img, 0, 0);
  return c.toDataURL("image/jpeg", 0.9);
}

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const clean = params.has("clean"); // page only, for recording

  const openSample = async (id: string, lab = false) => {
    setError(null);
    try {
      const sample = await loadSample(id);
      const next = { sample, original: sample.scene, image: `${import.meta.env.BASE_URL}samples/${id}/flat.jpg` };
      setScreen(lab ? { name: "lab", ...next } : { name: "check", ...next });
    } catch (e) {
      setError(`Could not load that sketch: ${e instanceof Error ? e.message : e}`);
    }
  };

  useEffect(() => {
    const id = params.get("sample");
    if (id) openSample(id, params.has("lab"));
  }, []);

  const onPhoto = async (file: Blob) => {
    setError(null);
    setBusy("Looking for the page…");
    try {
      const photo = await loadPhoto(file);
      setScreen({ name: "corners", photo, found: null });
      const found = await detectPage(photo);
      setScreen({ name: "corners", photo, found });
    } catch (e) {
      setScreen({ name: "start" });
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const onRead = async (photo: ImageData, quad: Quad | null) => {
    setError(null);
    try {
      setBusy("Straightening the page…");
      const { flat, norm } = await flattenPage(photo, quad);
      setBusy("Gemini is reading your sketch (about 10 seconds)…");
      const scene = await parseScene(flat);
      const sample: Sample = { id: `photo-${Date.now()}`, scene, flat, norm };
      setScreen({ name: "check", sample, original: scene, image: toUrl(flat) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const step = screen.name === "start" || screen.name === "corners" ? 0 : screen.name === "check" ? 1 : 2;

  return (
    <div className={clean ? "app clean" : "app"}>
      {!clean && (
        <header>
          <button className="brand" onClick={() => setScreen({ name: "start" })}>
            Sketch Lab
          </button>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s} className={i === step ? "on" : i < step ? "done" : ""}>
                {i + 1}. {s}
              </li>
            ))}
          </ol>
          <a className="source-link" href="https://github.com/aayushs-edu/sketch-lab" target="_blank" rel="noreferrer">
            <Github size={16} aria-hidden />
            Source
          </a>
        </header>
      )}
      <main>
        {screen.name === "start" && <Start onPhoto={onPhoto} onSample={(id) => openSample(id)} error={error} />}
        {screen.name === "corners" && (
          <>
            <Corners photo={screen.photo} found={screen.found} busy={busy} onRead={(q) => onRead(screen.photo, q)} onBack={() => setScreen({ name: "start" })} />
            {error && <p className="error floating">{error}</p>}
          </>
        )}
        {screen.name === "check" && (
          <div className="check">
            <Editor
              image={screen.image}
              size={[screen.sample.flat.width, screen.sample.flat.height]}
              scene={screen.sample.scene}
              original={screen.original}
              onChange={(scene) => setScreen({ ...screen, sample: { ...screen.sample, scene } })}
            />
            <div className="check-actions">
              <button onClick={() => setScreen({ name: "start" })}>Start over</button>
              <button className="primary" disabled={!screen.sample.scene.shapes.length} onClick={() => setScreen({ ...screen, name: "lab" })}>
                Looks right: predict and run
              </button>
            </div>
          </div>
        )}
        {screen.name === "lab" && (
          <Lab
            key={screen.sample.id + JSON.stringify(screen.sample.scene.shapes)}
            sample={screen.sample}
            clean={clean}
            autoChoose={params.get("choose")}
            speed={Number(params.get("speed")) || 1}
            autoRun={params.has("autorun") ? Number(params.get("autorun")) || 800 : null}
            onEdit={() => setScreen({ ...screen, name: "check" })}
            onNew={() => setScreen({ name: "start" })}
          />
        )}
        {busy && screen.name === "start" && <p className="status floating">{busy}</p>}
      </main>
    </div>
  );
}
