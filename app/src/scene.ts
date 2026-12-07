// Scene format shared with the parser (feasibility/parse_llm.py): coordinates are normalized to the
// flattened page, x right and y down.
export type ShapeType = "ramp" | "ball" | "box" | "rope" | "pulley" | "spring" | "anchor" | "ground";
export type Point = [number, number];

export interface Shape {
  id: string;
  type: ShapeType;
  bbox: [number, number, number, number]; // x0, y0, x1, y1
  confidence: number | null;
  incline: [Point, Point] | null; // ramps only: high end, low end of the sloped surface
  annotation: string | null;
}

export interface Connection {
  from: string;
  to: string;
  kind: "rope" | "spring" | "pivot";
}

export interface Scene {
  image_size: [number, number];
  shapes: Shape[];
  connections: Connection[];
  meta?: Record<string, unknown>;
}

export interface Sample {
  id: string;
  scene: Scene;
  flat: ImageData; // flattened page photo
  norm: ImageData; // lighting-normalized page: paper ~255, pencil dark, notebook rules mostly gone
}

async function loadImageData(url: string): Promise<ImageData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, c.width, c.height);
}

export async function loadSample(id: string): Promise<Sample> {
  const base = `${import.meta.env.BASE_URL}samples/${id}/`;
  const [scene, flat, norm] = await Promise.all([
    fetch(base + "scene.json").then((r) => r.json() as Promise<Scene>),
    loadImageData(base + "flat.jpg"),
    loadImageData(base + "norm.png"),
  ]);
  return { id, scene, flat, norm };
}
