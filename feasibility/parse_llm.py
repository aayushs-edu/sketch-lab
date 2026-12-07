"""Model-only parsing: Gemini reads the flattened sketch and returns shapes in the fixed vocabulary."""
import hashlib
import json
import time
from pathlib import Path
from typing import Literal, Optional

from pydantic import BaseModel, Field

from common import load_json, save_json
from vocab import CONNECTION_KINDS, SHAPE_TYPES

PROMPT_VERSION = "v1"

PROMPT = """You are reading a student's hand-drawn physics sketch on paper.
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
"""


class LlmShape(BaseModel):
    id: str = Field(description="short unique id such as ball1, ramp1")
    type: Literal[tuple(SHAPE_TYPES)]
    box_2d: list[int] = Field(description="[ymin, xmin, ymax, xmax], 0-1000")
    confidence: float
    incline_top: Optional[list[int]] = Field(None, description="ramps only: [y, x], 0-1000")
    incline_bottom: Optional[list[int]] = Field(None, description="ramps only: [y, x], 0-1000")
    annotation: Optional[str] = None


class LlmConnection(BaseModel):
    from_id: str
    to_id: str
    kind: Literal[tuple(CONNECTION_KINDS)]


class LlmScene(BaseModel):
    shapes: list[LlmShape]
    connections: list[LlmConnection]


def to_scene(raw, image_size):
    """Convert Gemini's 0-1000 [y, x] coordinates into the shared scene format (normalized x, y)."""
    shapes = []
    for s in raw["shapes"]:
        ymin, xmin, ymax, xmax = s["box_2d"]
        incline = None
        if s["type"] == "ramp" and s.get("incline_top") and s.get("incline_bottom"):
            (ty, tx), (by, bx) = s["incline_top"], s["incline_bottom"]
            incline = [[tx / 1000, ty / 1000], [bx / 1000, by / 1000]]
        shapes.append({
            "id": s["id"], "type": s["type"],
            "bbox": [min(xmin, xmax) / 1000, min(ymin, ymax) / 1000,
                     max(xmin, xmax) / 1000, max(ymin, ymax) / 1000],
            "confidence": s.get("confidence"), "incline": incline,
            "annotation": s.get("annotation"),
        })
    connections = [{"from": c["from_id"], "to": c["to_id"], "kind": c["kind"]}
                   for c in raw["connections"]]
    return {"image_size": image_size, "shapes": shapes, "connections": connections}


def list_models():
    from google import genai
    client = genai.Client()
    for m in client.models.list():
        if "generateContent" in (m.supported_actions or []):
            print(m.name)


def parse_image(image_path, image_size, model, raw_dir, retries=3):
    """Call Gemini (or reuse a cached response) and return a scene dict with timing metadata."""
    data = Path(image_path).read_bytes()
    key = hashlib.sha256(data + model.encode() + PROMPT.encode()).hexdigest()[:16]
    cache = Path(raw_dir) / f"{Path(image_path).stem}.{key}.json"
    if cache.exists():
        raw = load_json(cache)
        meta = raw.pop("_meta")
        meta["cached"] = True
    else:
        from google import genai
        from google.genai import types
        client = genai.Client()
        for attempt in range(retries):
            try:
                t0 = time.time()
                resp = client.models.generate_content(
                    model=model,
                    contents=[types.Part.from_bytes(data=data, mime_type="image/jpeg"), PROMPT],
                    config=types.GenerateContentConfig(response_mime_type="application/json",
                                                       response_schema=LlmScene),
                )
                latency = time.time() - t0
                break
            except Exception as e:  # rate limits on the free tier are common
                if attempt == retries - 1:
                    raise
                wait = 10 * (attempt + 1)
                print(f"  gemini error ({e}); retrying in {wait}s")
                time.sleep(wait)
        raw = json.loads(resp.text)
        usage = resp.usage_metadata
        meta = {"model": model, "resolved_model": getattr(resp, "model_version", None),
                "prompt_version": PROMPT_VERSION, "latency_s": round(latency, 2),
                "input_tokens": getattr(usage, "prompt_token_count", None),
                "output_tokens": getattr(usage, "candidates_token_count", None),
                "thinking_tokens": getattr(usage, "thoughts_token_count", None)}
        save_json(cache, {**raw, "_meta": meta})
        meta["cached"] = False
    scene = to_scene(raw, image_size)
    scene["meta"] = meta
    return scene
