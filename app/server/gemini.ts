// Server-side Gemini calls (REST, no SDK), shared by the api/ functions. The key comes from the environment
// and never leaves the server.
const defaultModel = () => process.env.GEMINI_MODEL || "gemini-3.8-flash"; // pinned, as in the feasibility test

export type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

export interface GeminiResult<T> {
  data: T;
  meta: { model: string; resolved_model: string | null; latency_s: number; input_tokens: number | null; output_tokens: number | null; thinking_tokens: number | null };
}

export class GeminiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
}

const RETRIES = 2;
const WAIT_MS = [2000, 5000];

// One structured-output call: `schema` is a Gemini responseSchema (OpenAPI subset), the reply is parsed JSON.
export async function callGemini<T>({ parts, schema, model = defaultModel() }: { parts: Part[]; schema: object; model?: string }): Promise<GeminiResult<T>> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("The server has no GEMINI_API_KEY set.", 500);
  const body = JSON.stringify({
    contents: [{ role: "user", parts }],
    generationConfig: { responseMimeType: "application/json", responseSchema: schema },
  });
  for (let attempt = 0; ; attempt++) {
    const t0 = Date.now();
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body,
    });
    const latency = (Date.now() - t0) / 1000;
    if (res.ok) {
      const json = (await res.json()) as GeminiResponse;
      const cand = json.candidates?.[0];
      const text: string = (cand?.content?.parts ?? [])
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("");
      if (!text) throw new GeminiError(`Gemini returned no answer (${cand?.finishReason ?? json.promptFeedback?.blockReason ?? "unknown reason"}).`, 502);
      let data: T;
      try {
        data = JSON.parse(text);
      } catch {
        throw new GeminiError("Gemini's answer was not valid JSON.", 502);
      }
      const u = json.usageMetadata ?? {};
      return {
        data,
        meta: {
          model,
          resolved_model: json.modelVersion ?? null,
          latency_s: Math.round(latency * 100) / 100,
          input_tokens: u.promptTokenCount ?? null,
          output_tokens: u.candidatesTokenCount ?? null,
          thinking_tokens: u.thoughtsTokenCount ?? null,
        },
      };
    }
    // rate limits and overloads are common and pass; anything else is a real error
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= RETRIES) {
      const detail = await res.text().catch(() => "");
      const msg = /"message":\s*"([^"]+)"/.exec(detail)?.[1] ?? res.statusText;
      throw new GeminiError(res.status === 429 ? "Gemini is rate-limiting requests; try again in a minute." : `Gemini error ${res.status}: ${msg}`, res.status === 429 ? 429 : 502);
    }
    await new Promise((r) => setTimeout(r, WAIT_MS[attempt]));
  }
}

// Best-effort per-IP limit: memory is per server instance and lost on cold starts, so it only slows down
// casual abuse of the shared key; it is not a security boundary.
const hits = new Map<string, number[]>();
export function rateLimited(request: Request, max: number, windowMs: number, bucket: string): boolean {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
