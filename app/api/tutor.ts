// The tutor call: Gemini explains a result Sketch Lab already measured. It is given the misconception template, the
// student's prediction, what actually happened (decided by the simulation, not the model) and the measured numbers,
// and must explain using only those. It picks one of the app's own follow-up questions by index.
import { callGemini, GeminiError, json, rateLimited } from "../server/gemini.js"; // .js: Vercel runs api/ as native ESM

const SCHEMA = {
  type: "OBJECT",
  properties: {
    misconception: { type: "STRING", enum: ["yes", "no"], description: "does the student's prediction show the named misconception" },
    explanation: { type: "STRING", description: "2 or 3 short sentences for a student" },
    followUp: { type: "INTEGER", description: "index of the follow-up question to ask: 0 or 1" },
  },
  required: ["misconception", "explanation", "followUp"],
};

interface Body {
  misconception: string;
  physics: string;
  question: string;
  note: string | null;
  choices: string[];
  chosen: string;
  correct: string;
  right: boolean;
  headline: string;
  facts: string[];
  followUps: string[];
}

const str = (v: unknown, max = 600) => (typeof v === "string" ? v.slice(0, max) : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.slice(0, 8).map((x) => str(x, 300)) : []);

function prompt(b: Body) {
  return `You are a friendly physics tutor for a middle or high school student. The student drew a setup on paper, Sketch Lab simulated it, and the student predicted the result first.

Misconception this activity targets: "${b.misconception}"
The correct physics: ${b.physics}

Question asked: ${b.question}${b.note ? `\nNote shown to the student: ${b.note}` : ""}
Choices: ${b.choices.map((c, i) => `(${i + 1}) ${c}`).join("  ")}
Student predicted: "${b.chosen}"
What the simulation measured: ${b.headline}
So the correct choice was: "${b.correct}". The student was ${b.right ? "RIGHT" : "WRONG"}.
Measured and given values (use only these numbers; do not invent any):
${b.facts.map((f) => `- ${f}`).join("\n")}

Write "explanation": 2 or 3 short sentences, addressed to the student ("you"). Say whether the prediction matched, explain why using the numbers above, and connect it to the correct physics. If the outcome was decided by something other than mass (for example different string lengths or swing angles), say so plainly. Do not contradict the measured result. No formulas beyond simple ones, no markdown.
Set "misconception" to "yes" only if the student's prediction is what someone holding the misconception "${b.misconception}" would choose; otherwise "no".
Set "followUp" to the index of the better next question for this student: ${b.followUps.map((q, i) => `${i}: "${q}"`).join("; ")}. Pick 0 if the student showed the misconception, 1 if they already understand it.`;
}

export async function POST(request: Request): Promise<Response> {
  if (rateLimited(request, 60, 10 * 60_000, "tutor")) return json({ error: "Too many requests; wait a few minutes." }, 429);
  let raw: Record<string, unknown>;
  try {
    raw = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Expected a JSON body." }, 400);
  }
  const b: Body = {
    misconception: str(raw.misconception, 120),
    physics: str(raw.physics),
    question: str(raw.question, 300),
    note: raw.note ? str(raw.note, 300) : null,
    choices: strs(raw.choices),
    chosen: str(raw.chosen, 200),
    correct: str(raw.correct, 200),
    right: raw.right === true,
    headline: str(raw.headline, 400),
    facts: strs(raw.facts),
    followUps: strs(raw.followUps).slice(0, 2),
  };
  if (!b.misconception || !b.chosen || !b.headline || b.followUps.length !== 2) return json({ error: "Missing fields." }, 400);
  try {
    const { data, meta } = await callGemini<{ misconception: string; explanation: string; followUp: number }>({ parts: [{ text: prompt(b) }], schema: SCHEMA });
    return json({ ...data, meta });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Tutor failed." }, e instanceof GeminiError ? e.status : 500);
  }
}
