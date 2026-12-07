// The tutor: after a run, explain the result and ask one follow-up question.
//
// What is right is decided by the simulation's measurement (predict.ts). Gemini is given the measured numbers and
// the misconception templates, picks which misconception (if any) the student's answer shows, writes a short
// explanation using only those numbers, and picks one of the template's follow-up questions. Follow-ups and their
// answers are written here, not by the model. If the call fails, a built-in explanation is used instead.
import { postJson } from "./capture/api";
import { MISCONCEPTIONS, type Choice, type Outcome, type Question, type TemplateId } from "./predict";

export interface FollowUp {
  question: string;
  choices: string[];
  answer: number;
  why: string;
}

export const FOLLOW_UPS: Record<TemplateId, FollowUp[]> = {
  "mass-ramp": [
    {
      question: "Drop a bowling ball and a tennis ball from the same height (ignore air). Which lands first?",
      choices: ["The bowling ball", "The tennis ball", "They land together"],
      answer: 2,
      why: "Gravity gives every object the same acceleration, 9.8 m/s². The heavier ball is pulled harder but is also harder to speed up, by exactly the same factor.",
    },
    {
      question: "A hollow ball and a solid ball of the same mass race down this ramp. Which wins?",
      choices: ["The hollow ball", "The solid ball", "They tie"],
      answer: 1,
      why: "Mass still does not matter, but shape does: a hollow ball puts more of its energy into spinning, so less goes into moving down the ramp.",
    },
  ],
  "mass-pendulum": [
    {
      question: "You want a pendulum to swing more slowly. What should you change?",
      choices: ["Use a heavier bob", "Use a longer string", "Use a lighter bob"],
      answer: 1,
      why: "The time per swing depends on the string's length, T = 2π√(L/g). The bob's mass does not appear in it.",
    },
    {
      question: "If you make the string 4 times longer, how does the time per swing change?",
      choices: ["4 times longer", "2 times longer", "No change"],
      answer: 1,
      why: "T grows with the square root of the length: √4 = 2.",
    },
  ],
  "force-motion": [
    {
      question: "On a real wooden floor the box slows down after the push. What slows it?",
      choices: ["Friction from the floor", "The push running out", "Gravity pulling it back"],
      answer: 0,
      why: "Friction is a force opposite to the motion. With no friction (ice) nothing slows the box, as the first run showed.",
    },
    {
      question: "A hockey puck slides across smooth ice after being hit. What horizontal force keeps it moving?",
      choices: ["The force of the hit, carried along", "None: it keeps moving on its own", "A force that slowly fades"],
      answer: 1,
      why: "Once the stick stops touching it, nothing pushes the puck forward. It keeps moving because nothing (almost) slows it: Newton's first law.",
    },
  ],
};

export interface TutorReply {
  right: boolean;
  misconception: string | null; // name, when the answer shows the template's misconception
  explanation: string;
  followUp: FollowUp;
  source: "gemini" | "built-in";
}

interface ModelReply {
  misconception: "yes" | "no";
  explanation: string;
  followUp: number;
}

export async function tutor(q: Question, chosen: Choice, outcome: Outcome): Promise<TutorReply> {
  const right = chosen.id === outcome.correct;
  const correctText = q.choices.find((c) => c.id === outcome.correct)?.text ?? outcome.correct;
  const m = MISCONCEPTIONS[q.template];
  const fallback = builtIn(q, chosen, outcome, right);
  try {
    const reply = await postJson<ModelReply>("/api/tutor", {
      misconception: m.name,
      physics: m.physics,
      question: q.prompt,
      note: q.note,
      choices: q.choices.map((c) => c.text),
      chosen: chosen.text,
      correct: correctText,
      right,
      headline: outcome.headline,
      facts: outcome.facts,
      followUps: FOLLOW_UPS[q.template].map((f) => f.question),
    });
    const explanation = reply.explanation?.trim();
    if (!explanation) return fallback;
    const followUp = FOLLOW_UPS[q.template][reply.followUp === 1 ? 1 : 0];
    return { right, misconception: reply.misconception === "yes" ? m.name : null, explanation, followUp, source: "gemini" };
  } catch {
    return fallback;
  }
}

// a correct, plainer explanation for when the model is unavailable
function builtIn(q: Question, chosen: Choice, o: Outcome, right: boolean): TutorReply {
  const m = MISCONCEPTIONS[q.template];
  const showsMisconception =
    (q.template === "mass-ramp" && chosen.id === "heavy") ||
    (q.template === "mass-pendulum" && chosen.id !== "same" && o.correct === "same") ||
    (q.template === "force-motion" && chosen.id === "stops" && o.correct === "steady");
  let explanation = `${o.headline} ${m.physics}`;
  if (q.template === "mass-pendulum" && o.correct !== "same")
    explanation = `${o.headline} The difference comes from the string lengths, not the masses: ${m.physics}`;
  return {
    right,
    misconception: showsMisconception ? m.name : null,
    explanation,
    followUp: FOLLOW_UPS[q.template][right ? 1 : 0],
    source: "built-in",
  };
}
