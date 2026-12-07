# Sketch Lab: build kickoff brief

Written 2026-11-28. Source of truth for scope and the demo; copied into the repo so every session has it.

## 1. The hackathon

- **Event:** Slay Hacks 2026, https://slayy-hacks.devpost.com/ (online, Devpost, students only). Theme: "Create with AI", with no tracks and no sponsors.
- **Deadline:** **Monday, December 7, 2026, 5:00 PM EST (2:00 PM PT).** Judging runs Dec 8 to 15, and winners are announced Dec 17.
- **Prizes:** 1st $2,000, 2nd $1,200, 3rd $800. Best Beginner is for first-time hackers only.
- **Judging (rules page, authoritative):**

  | Criterion | Weight |
  | --- | --- |
  | Innovation and Originality | 25% |
  | Technical Implementation | 25% |
  | Real World Impact | 20% |
  | AI Integration and Responsible Use | 15% |
  | User Experience and Presentation | 15% |

  The overview page shows a different 30/30/20/20 version. Plan for the table above.
- **Judge:** Dr. Aliza Bano, a researcher and educator. Expect rigor and honesty about limits to count.
- **Required submission:** project name and overview; problem and solution with intended audience; AI implementation (models, APIs, how used); a **working demo link** with access instructions; screenshots; a **public source repo** with documentation and setup steps; a **demo video** of about 2 to 4 minutes; disclosure of limitations and external dependencies. One submission per project.
- **Rules notes:** pre-existing code is not banned, but the work must be original and dependencies disclosed. Misrepresenting what the app does is grounds for disqualification, so never fake a demo shot.

## 2. What the app does

**Pitch:** Draw a physics problem on paper, predict what will happen, and watch your own drawing come to life to show whether you were right.

**Core innovation:** the student's hand-drawn lines become the physics bodies, in place and in their own pencil texture. The simulation runs only after the student commits a prediction. The gap between the prediction and the result names the student's misconception.

**User flow:**
1. The student sketches a setup on paper (ramp, balls, box, pulley, spring) and takes a photo or holds it up to the webcam.
2. The app flattens the page, recognizes the shapes, and shows its reading. The student can drag-correct any misread shape.
3. The app asks one prediction question (for example, "Which ball reaches the bottom first?"), and the student taps an answer.
4. The drawn objects peel off the page and the simulation runs on top of the sketch.
5. If the prediction was wrong, the tutor names the misconception (for example, "heavier objects fall faster") and asks one follow-up question.

**Audience:** middle school, high school and intro college physics students, and their teachers.

## 3. The demo video (about 2 minutes)

| Time | Shot |
| --- | --- |
| 0:00 to 0:20 | **The hook, with no narration.** A pencil sketch of a ramp, a ball and a box on paper. The camera holds still. The drawn ball, still in pencil texture, peels off the page, rolls down the drawn ramp and knocks the box. |
| 0:20 to 0:35 | The problem: "Students carry physics misconceptions for years. Simulations help, but nobody builds one for their own homework problem." |
| 0:35 to 1:05 | Sketch two balls of different sizes on a ramp. The app asks which reaches the bottom first. The student taps "the heavy one." |
| 1:05 to 1:25 | Both drawn balls roll and tie. The tutor names the misconception and asks one follow-up question. |
| 1:25 to 1:45 | Fast montage: a pendulum, a pulley and a spring, each sketched and animated in seconds. |
| 1:45 to 2:00 | Honesty slide: which shapes it understands, how accurately it parsed sketches in our own tests (real numbers), and the prior art it builds on. |

Every shot must be real app output, recorded from the deployed build.

## 4. Scope

**Minimum viable winning submission:**
- A web app, deployed to a public URL, that takes a photo upload or webcam capture.
- A fixed vocabulary of primitives: ramp/incline, ball, box, rope, pulley and spring, plus fixed anchors and the ground.
- Sketch-to-scene parsing, with a drag-to-correct mode.
- A 2D physics simulation drawn over the original sketch, using cut-out pencil sprites.
- A predict-then-run flow with at least three misconception templates:
  - Heavier objects fall or roll faster.
  - A pendulum's period depends on its mass.
  - A force is needed to keep an object moving.
- A README with setup steps, models used, limitations, a parsing accuracy table, and prior art.

**Explicitly do not build:** 3D, freeform shapes outside the vocabulary, accounts or logins, a problem library, live video tracking of the page, a teacher dashboard, or a mobile app.

## 5. Architecture and stack (suggested; change it if a test shows something better)

- **Frontend:** React + Vite (TypeScript), deployed to Vercel. All physics and rendering run in the browser.
- **Capture and page flattening:** detect the page's corners and correct the perspective. OpenCV.js in the browser, or a small Python endpoint.
- **Parsing:** a vision LLM (**Gemini**, the only key available) with structured JSON output constrained to the vocabulary, called from a Vercel serverless function so the key stays secret.
  `{ shapes: [{ id, type, bbox, points?, radius?, angle?, anchoredTo? }], connections: [{ from, to, kind: "rope"|"spring"|"pivot" }] }`
- **Geometry refinement (likely needed):** model for shape types and rough positions; exact geometry from OpenCV contour, line and circle detection.
- **Sprites:** cut each shape's pixels out of the photo using its contour mask so the pencil texture moves; fill the hole by inpainting or sampling the paper color.
- **Physics:** Matter.js. Build bodies from the scene JSON and map each sprite onto its body.
- **Tutor:** one LLM call given the scene JSON, the prediction and the simulation outcome. Returns `{ correct, misconception, explanation, followUpQuestion }`. Misconception templates live in code; the model picks and fills one rather than inventing physics.
- **Responsible AI (15%):** always show the parsed reading before simulating and allow correction; flag low-confidence shapes; do not keep student photos after the session, and say so in the UI.

## 6. Build order (riskiest first)

1. **Parsing feasibility test, before any UI** (3 to 5 hours): 20 real sketches, model-only vs model + OpenCV, scored against hand labels. Decision gate on the numbers; record them for the honesty slide. (See `feasibility/`.)
2. **The hook end to end:** one ramp, ball and box photo, cut-out sprites, Matter.js, ball rolling in place. Make it look great.
3. **Correction UI:** drag and fix shapes, re-run.
4. **Predict-then-run flow**, three misconception templates, tutor call.
5. **Remaining primitives:** pulley, rope, spring, pendulum.
6. **Deploy, README** (setup, models, limitations, accuracy table, prior art), screenshots.
7. **Record and edit the video.** Leave at least a full day before the deadline.

## 7. Known risks

| Risk | Mitigation |
| --- | --- |
| The vision model misreads rough sketches or misplaces geometry | Constrained vocabulary, hybrid OpenCV geometry, drag-to-correct UI |
| Sprite cut-outs look ugly (halos, missing strokes) | Dilate masks slightly, soft shadow on lift-off; test on real pencil photos early |
| Physics looks wrong (tunneling, jitter) | Tune Matter.js (more substeps); keep shapes reasonably sized |
| Lighting and perspective of phone photos | White paper, dark pencil or marker, page-corner detection; capture tips in the UI |
| API cost or latency during judging | Cache parses for demo examples; ship 3 to 4 preloaded sample sketches |
| Timeline (8 days as of Nov 28; builder is on other hackathons too) | Follow the build order strictly; stop adding primitives if the hook and predict flow are not polished |

## 8. Prior art (be open about it in the README and video)

- **Augmented Physics** (UIST 2024): static textbook diagrams to interactive simulations. https://arxiv.org/abs/2405.18614
- **LivePhys** (2026): "scan-to-play" framework for static physics problems. https://arxiv.org/pdf/2607.20990

**How Sketch Lab differs:** it works on the student's own hand sketch on paper, not printed diagrams; the drawing itself becomes the animated object; and it uses a predict-observe-explain loop where the student commits a prediction and the app diagnoses the specific misconception.

Do not claim to be "the first" anything.

## 9. Reference

Full research doc (rules analysis, ideation, scoring): https://claude.ai/artifact/5WSSyWvqw3UhxmTLa2SunH
