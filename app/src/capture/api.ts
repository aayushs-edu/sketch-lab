// Calls to the app's serverless functions (app/api/), which hold the Gemini key.
import type { Scene } from "../scene";

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Could not reach the Sketch Lab server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const why = data?.error ?? `Server error ${res.status}.`;
    throw new Error(res.status === 429 ? `Slow down: ${why}` : why);
  }
  return data as T;
}

// Send the flattened page (not the raw photo) to Gemini, as the feasibility test did.
export async function parseScene(flat: ImageData): Promise<Scene> {
  const c = document.createElement("canvas");
  c.width = flat.width;
  c.height = flat.height;
  c.getContext("2d")!.putImageData(flat, 0, 0);
  const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Could not encode the page."))), "image/jpeg", 0.92));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const { scene } = await postJson<{ scene: Scene }>("/api/parse", { image: btoa(bin), size: [flat.width, flat.height] });
  return scene;
}
