// POST /api/parse  { image: base64 JPEG of the flattened page, size: [w, h] }  ->  { scene }
// A port of feasibility/parse_llm.py: the same prompt (v1) and the same response schema the Python SDK sent,
// so the app parses the way the reported accuracy numbers were measured. Photos are not stored.
import { callGemini, GeminiError, json, rateLimited } from "../server/gemini.js"; // .js: Vercel runs api/ as native ESM, which needs extensions

const PROMPT_VERSION = "v1";

const PROMPT = `You are reading a student's hand-drawn physics sketch on paper.
List every object in the drawing using ONLY these types:
- ramp: an inclined surface, usually a right triangle or a slanted line resting on the ground.
- ball: a circle meant to move (a rolling ball, a pendulum bob).
- box: a rectangle or square block.
- rope: a string or line that connects objects (including a pendulum string or a rope over a pulley).
- pulley: a circle with a fixed axle that a rope passes over.
- spring: a zigzag or coil.
- anchor: a fixed support such as a ceiling, wall, or hatched mount that things hang from or attach to.
- ground: the floor or base line.

For each object give box_2d as [ymin, xmin, ymax, xmax] normalized to 0-1000, tight around the drawn strokes.
For each ramp also give incline_top and incline_bottom as [y, x] (0-1000) for the high and low ends of the sloped surface.
Copy any handwritten text that labels an object (for example "2 kg", "m", "heavy") into its annotation.
Set confidence (0-1) to how sure you are of the type.
List connections: for every rope or spring, one connection from it to each object it attaches to (kind "rope" or "spring");
for an object pinned in place by an axle or hinge, a "pivot" connection from that object to what it is pinned to.
Ignore arrows, axes, dimension lines, and text that does not label an object. Do not invent objects that are not drawn.
`;

const SHAPE_TYPES = ["ramp", "ball", "box", "rope", "pulley", "spring", "anchor", "ground"];
const CONNECTION_KINDS = ["rope", "spring", "pivot"];

// exactly what google-genai built from the pydantic models in parse_llm.py (t_schema(LlmScene))
const pair = (description: string) => ({ type: "ARRAY", items: { type: "INTEGER" }, nullable: true, description });
const SCHEMA = {
  type: "OBJECT",
  title: "LlmScene",
  properties: {
    shapes: {
      type: "ARRAY",
      title: "Shapes",
      items: {
        type: "OBJECT",
        title: "LlmShape",
        properties: {
          id: { type: "STRING", title: "Id", description: "short unique id such as ball1, ramp1" },
          type: { type: "STRING", title: "Type", enum: SHAPE_TYPES },
          box_2d: { type: "ARRAY", title: "Box 2D", items: { type: "INTEGER" }, description: "[ymin, xmin, ymax, xmax], 0-1000" },
          confidence: { type: "NUMBER", title: "Confidence" },
          incline_top: { ...pair("ramps only: [y, x], 0-1000"), title: "Incline Top" },
          incline_bottom: { ...pair("ramps only: [y, x], 0-1000"), title: "Incline Bottom" },
          annotation: { type: "STRING", title: "Annotation", nullable: true },
        },
        propertyOrdering: ["id", "type", "box_2d", "confidence", "incline_top", "incline_bottom", "annotation"],
        required: ["id", "type", "box_2d", "confidence"],
      },
    },
    connections: {
      type: "ARRAY",
      title: "Connections",
      items: {
        type: "OBJECT",
        title: "LlmConnection",
        properties: {
          from_id: { type: "STRING", title: "From Id" },
          to_id: { type: "STRING", title: "To Id" },
          kind: { type: "STRING", title: "Kind", enum: CONNECTION_KINDS },
        },
        propertyOrdering: ["from_id", "to_id", "kind"],
        required: ["from_id", "to_id", "kind"],
      },
    },
  },
  propertyOrdering: ["shapes", "connections"],
  required: ["shapes", "connections"],
};

interface LlmShape {
  id: string;
  type: string;
  box_2d: number[];
  confidence: number;
  incline_top?: number[] | null;
  incline_bottom?: number[] | null;
  annotation?: string | null;
}
interface LlmScene {
  shapes: LlmShape[];
  connections: { from_id: string; to_id: string; kind: string }[];
}

// Gemini's 0-1000 [y, x] coordinates -> the shared scene format (normalized x, y), as to_scene does
function toScene(raw: LlmScene, imageSize: [number, number]) {
  const shapes = raw.shapes.map((s) => {
    const [ymin, xmin, ymax, xmax] = s.box_2d;
    let incline = null;
    if (s.type === "ramp" && s.incline_top?.length && s.incline_bottom?.length) {
      const [ty, tx] = s.incline_top;
      const [by, bx] = s.incline_bottom;
      incline = [[tx / 1000, ty / 1000], [bx / 1000, by / 1000]];
    }
    return {
      id: s.id,
      type: s.type,
      bbox: [Math.min(xmin, xmax) / 1000, Math.min(ymin, ymax) / 1000, Math.max(xmin, xmax) / 1000, Math.max(ymin, ymax) / 1000],
      confidence: s.confidence ?? null,
      incline,
      annotation: s.annotation ?? null,
    };
  });
  const connections = raw.connections.map((c) => ({ from: c.from_id, to: c.to_id, kind: c.kind }));
  return { image_size: imageSize, shapes, connections };
}

const MAX_B64 = 3_500_000; // under Vercel's 4.5 MB request limit; a flattened page JPEG is ~0.5 MB

export async function POST(request: Request): Promise<Response> {
  if (rateLimited(request, 20, 10 * 60_000, "parse")) return json({ error: "Too many sketches from this address; wait a few minutes and try again." }, 429);
  let body: { image?: unknown; size?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: "Expected a JSON body." }, 400);
  }
  const image = typeof body.image === "string" ? body.image.replace(/^data:image\/jpeg;base64,/, "") : "";
  const size = body.size;
  if (!image || !Array.isArray(size) || size.length !== 2 || !size.every((v) => Number.isFinite(v) && v > 0))
    return json({ error: "Expected { image: base64 JPEG, size: [width, height] }." }, 400);
  if (image.length > MAX_B64) return json({ error: "That image is too large." }, 413);
  try {
    const { data, meta } = await callGemini<LlmScene>({
      parts: [{ inline_data: { mime_type: "image/jpeg", data: image } }, { text: PROMPT }],
      schema: SCHEMA,
    });
    if (!Array.isArray(data.shapes) || !Array.isArray(data.connections)) return json({ error: "Gemini's answer did not match the scene format." }, 502);
    const scene = { ...toScene(data, size as [number, number]), meta: { ...meta, prompt_version: PROMPT_VERSION } };
    return json({ scene });
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    return json({ error: e instanceof Error ? e.message : "Parsing failed." }, status);
  }
}
