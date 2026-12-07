// Predict, then run: one question the sketch can answer, the drawing comes to life, and the tutor explains.
import { Check, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { buildWorld, type BuildOptions, type World } from "./physics";
import { questionFor, type Choice, type Measure, type Outcome } from "./predict";
import type { Sample } from "./scene";
import Stage, { inkOf, type Phase } from "./Stage";
import { tutor, type TutorReply } from "./tutor";

interface Props {
  sample: Sample;
  onEdit: () => void;
  onNew: () => void;
  autoChoose?: string | null; // for scripted screenshots: pick this choice id at once
  autoRun?: number | null; // for recording: run after this many ms when there is no question
  clean?: boolean;
  speed?: number; // starting playback rate, from ?speed=
}

const NO_OPTIONS: BuildOptions = {};
const SPEEDS = [0.1, 0.25, 0.5, 1, 2];

export default function Lab({ sample, onEdit, onNew, autoChoose, autoRun, clean, speed: speed0 = 1 }: Props) {
  const question = useMemo(() => {
    const { width: W, height: H } = sample.flat;
    return questionFor(buildWorld(sample.scene, W, H, inkOf(sample)));
  }, [sample]);
  const [runId, setRunId] = useState(0);
  const [options, setOptions] = useState<BuildOptions>(question?.options ?? NO_OPTIONS);
  const [phase, setPhase] = useState<Phase>("idle");
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [retryOutcome, setRetryOutcome] = useState<Outcome | null>(null);
  const [reply, setReply] = useState<TutorReply | null>(null);
  const [tutorBusy, setTutorBusy] = useState(false);
  const [followPick, setFollowPick] = useState<number | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [showVectors, setShowVectors] = useState(true);
  const [showBodies, setShowBodies] = useState(false);
  const [showTrail, setShowTrail] = useState(true);
  const [speed, setSpeed] = useState(speed0);
  const measure = useRef<Measure | null>(null);
  const isRetry = useRef(false);
  const autoDone = useRef(false);

  const run = (opts: BuildOptions, retry = false) => {
    measure.current = question ? question.measure() : null;
    isRetry.current = retry;
    setOptions(opts);
    setRunId((n) => n + 1);
  };

  const choose = (c: Choice) => {
    setChosen(c);
    setOutcome(null);
    setRetryOutcome(null);
    setReply(null);
    setFollowPick(null);
    run(question!.options);
  };

  if (!autoDone.current && ((autoChoose && question) || autoRun != null)) {
    autoDone.current = true;
    const c = question?.choices.find((x) => x.id === autoChoose);
    if (c) queueMicrotask(() => choose(c));
    else if (autoRun != null) setTimeout(() => run(question?.options ?? NO_OPTIONS), autoRun);
  }

  const onDone = (world: World) => {
    const m = measure.current;
    if (!m || !question) return;
    const o = m.result(world);
    measure.current = null; // measured once per run
    if (!o) return;
    if (isRetry.current) {
      setRetryOutcome(o);
      return;
    }
    setOutcome(o);
    if (!chosen) return;
    setTutorBusy(true);
    tutor(question, chosen, o)
      .then(setReply)
      .finally(() => setTutorBusy(false));
  };

  const running = phase === "lifting" || phase === "running";
  const right = chosen && outcome ? chosen.id === outcome.correct : null;

  return (
    <div className={clean ? "lab clean" : "lab"}>
      <div className="lab-stage">
        <Stage
          sample={sample}
          runId={runId}
          showBodies={showBodies}
          showVectors={showVectors}
          showTrail={showTrail}
          speed={speed}
          options={options}
          runMs={question?.runMs}
          onPhase={setPhase}
          onNotes={setNotes}
          onStep={(w, ms) => {
            const m = measure.current;
            if (!m) return;
            m.step(w, ms);
            if (m.ready?.(w)) onDone(w); // show the answer as soon as it is measured; the run keeps going
          }}
          onDone={onDone}
        />
        {!clean && (
          <div className="stage-tools">
            <div className="speed" role="group" aria-label="Playback speed">
              <span>Speed</span>
              <span className="speed-set">
                {SPEEDS.map((x) => (
                  <button key={x} className={x === speed ? "on" : ""} aria-pressed={x === speed} onClick={() => setSpeed(x)}>
                    {x}×
                  </button>
                ))}
              </span>
            </div>
            <label>
              <input type="checkbox" checked={showVectors} onChange={(e) => setShowVectors(e.target.checked)} /> Forces and velocity
            </label>
            <label>
              <input type="checkbox" checked={showTrail} onChange={(e) => setShowTrail(e.target.checked)} /> Strobe trail
            </label>
            <label>
              <input type="checkbox" checked={showBodies} onChange={(e) => setShowBodies(e.target.checked)} /> Physics shapes
            </label>
          </div>
        )}
      </div>

      {!clean && (
        <aside className="lab-panel">
          {question ? (
            <section className="card">
              <h2 className="prompt">{question.prompt}</h2>
              {question.note && <p className="muted">{question.note}</p>}
              <div className="choices">
                {question.choices.map((c) => (
                  <button
                    key={c.id}
                    className={[
                      "choice",
                      chosen?.id === c.id ? "picked" : "",
                      outcome && c.id === outcome.correct ? "correct" : outcome && chosen?.id === c.id ? "missed" : "",
                    ].join(" ")}
                    disabled={running}
                    onClick={() => choose(c)}
                  >
                    <span>{c.text}</span>
                    {outcome && c.id === outcome.correct && <Check size={16} aria-label="what happened" />}
                    {outcome && chosen?.id === c.id && c.id !== outcome.correct && <span className="tag">your prediction</span>}
                  </button>
                ))}
              </div>
              {!chosen && <p className="muted small">Tap your prediction. The drawing runs after you commit.</p>}
            </section>
          ) : (
            <section className="card">
              <h2 className="prompt">Watch your drawing move</h2>
              <p className="muted">
                There is no prediction question for this setup yet. Questions exist for two balls of different mass on a ramp, two pendulums of different mass, and a box
                on the floor.
              </p>
              <button className="primary" disabled={running} onClick={() => run(NO_OPTIONS)}>
                {runId ? "Run again" : "Run"}
              </button>
            </section>
          )}

          {running && <p className="status">Running the simulation…</p>}

          {outcome && chosen && (
            <section className={`card result ${right ? "right" : "wrong"}`}>
              <p className="verdict">
                {right ? <Check size={15} aria-hidden /> : <X size={15} aria-hidden />}
                {right ? "Your prediction was right" : "Not what you predicted"}
              </p>
              <p className="headline">{outcome.headline}</p>
              {tutorBusy && <p className="status">The tutor is looking at the result…</p>}
              {reply && (
                <>
                  {reply.misconception && !right && (
                    <p className="misconception">
                      A very common idea: <strong>“{reply.misconception.toLowerCase()}.”</strong> The run shows why it does not hold.
                    </p>
                  )}
                  <p>{reply.explanation}</p>
                  <p className="source">{reply.source === "gemini" ? "Explained by Gemini from Sketch Lab's measurements." : "Built-in explanation (the AI tutor was unavailable)."}</p>
                  <div className="follow">
                    <h3>One more question</h3>
                    <p>{reply.followUp.question}</p>
                    <div className="choices">
                      {reply.followUp.choices.map((c, i) => (
                        <button
                          key={c}
                          className={["choice small", followPick === i ? "picked" : "", followPick != null && i === reply.followUp.answer ? "correct" : ""].join(" ")}
                          onClick={() => setFollowPick(i)}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    {followPick != null && (
                      <p className={followPick === reply.followUp.answer ? "good" : "bad"}>
                        {followPick === reply.followUp.answer ? "Yes. " : "Not quite. "}
                        {reply.followUp.why}
                      </p>
                    )}
                  </div>
                </>
              )}
              <details className="facts">
                <summary>What Sketch Lab measured</summary>
                <ul>
                  {outcome.facts.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </details>
              <div className="row">
                <button disabled={running} onClick={() => run(question!.options)}>
                  Replay
                </button>
                {question?.retry && (
                  <button disabled={running} onClick={() => run(question.retry!.options, true)}>
                    {question.retry.label}
                  </button>
                )}
              </div>
              {retryOutcome && <p className="headline small">{retryOutcome.headline}</p>}
            </section>
          )}

          {notes.length > 0 && (
            <section className="card subtle">
              <h3>Assumptions</h3>
              <ul className="notes">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </section>
          )}

          <div className="row">
            <button onClick={onEdit}>Fix the reading</button>
            <button onClick={onNew}>New sketch</button>
          </div>
        </aside>
      )}
    </div>
  );
}
