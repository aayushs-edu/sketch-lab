# Sketch Lab

**Draw a physics problem on paper, predict what will happen, and watch your own drawing move.**

Sketch Lab reads a photo of a hand-drawn physics setup (ramps, balls, boxes, pendulums, pulleys, springs), shows the student exactly what it read so they can fix it, asks them to predict the outcome, and then makes the pencil strokes themselves peel off the page and move with real physics, with forces, velocities and impulses drawn on. If the prediction was wrong, a tutor names the misconception, explains the result using the numbers the simulation measured, and asks one follow-up question.

- **Live demo:** https://sketch-lab-opal.vercel.app (no login; try a sample sketch or upload a photo)
- **Video:** _add the video link here_
- Built for [Slay Hacks 2026](https://slayy-hacks.devpost.com/) (theme: Create with AI).

![Screenshots](docs/screenshots/overview.png)

## Who it is for and why

Middle school, high school and intro college physics students, and their teachers. Students carry intuitive misconceptions for years: that heavier objects fall faster, that a heavier pendulum swings faster, that a moving object needs a force to keep moving. Committing to a prediction and then seeing it fail (predict, observe, explain) is one of the most effective ways to change those ideas, and simulations help, but nobody builds a simulation for the problem a student just drew on their homework. Sketch Lab does that from the drawing itself.

## How it works

1. **Capture.** Upload a photo or use the webcam. The page's corners are found and the page is flattened and lighting-normalized in the browser (OpenCV.js). The student can drag the corners if detection is off.
2. **Read.** The flattened page goes to **Gemini (`gemini-3.8-flash`, pinned)** with a structured-output schema that only allows our shape vocabulary: `ramp, ball, box, rope, pulley, spring, anchor, ground`, with boxes, ramp slope endpoints, handwritten labels (masses like "2 kg" or "2M") and connections (what each rope or spring is tied to).
3. **Check.** The reading is drawn over the page. Shapes the model is unsure of are flagged. The student can drag, resize, retype, delete or add shapes and edit masses. Nothing is simulated until they confirm.
4. **Predict.** If the sketch fits a misconception template, the app asks one question (for example "Which ball speeds up faster?") and the student commits an answer.
5. **Watch.** Each moving object's pencil strokes are cut out of the photo, with the hole filled from nearby paper, and placed on a physics body (Matter.js plus our own constraint and friction code). Ropes and springs are cut out too and turn and stretch with their ends. Arrows show gravity, normal force, friction, rope tension, spring force, velocity and collision impulse, each measured from the simulation rather than taken from a formula. A strobe trail leaves a faded copy of each moving drawing at a fixed time step (0.1 s, or 0.2 s for pendulums and 0.25 s for a pushed box), like a multiple-exposure photo, so equal acceleration shows up as matching spacing. A speed control (0.1× to 2×) replays fast motion, such as springs, in slow motion; the stage labels any speed other than 1×.
6. **Explain.** Which answer was right is decided by the simulation's measurement, never by the model. Gemini gets the misconception template, the prediction, the measured outcome and the numbers, and writes a 2 to 3 sentence explanation using only those numbers. It also says whether the prediction shows the misconception and picks one of two follow-up questions that we wrote, with answers in code.

### Misconception templates

| Template | Detected when the sketch has | Question | Measured |
| --- | --- | --- | --- |
| Heavier objects fall or roll faster | two balls of different mass (written, or by size) on a ramp | Which ball speeds up faster? | each ball's acceleration while on the ramp |
| A pendulum's period depends on its mass | two pendulums with different masses | Which swings back and forth faster? | each pendulum's period from its turning points |
| A force is needed to keep an object moving | a box on the floor | After one push on ice, what does the box do? | speed after the push; a second run on a real floor shows friction |

Other sketches (ball into box, pulleys, a box on a ramp tied over a pulley, springs) run without a question.

## AI use, and where it is not used

| Step | How | Model |
| --- | --- | --- |
| Reading the sketch | structured JSON constrained to the vocabulary; prompt and schema in [`app/api/parse.ts`](app/api/parse.ts), identical to the tested [`feasibility/parse_llm.py`](feasibility/parse_llm.py) | Gemini `gemini-3.8-flash` |
| Tutor explanation | explains a result the app already measured; may only use the given numbers; picks misconception yes/no and follow-up 0/1 ([`app/api/tutor.ts`](app/api/tutor.ts)) | Gemini `gemini-3.8-flash` |
| Page detection, flattening, ink cut-outs | classical computer vision | none (OpenCV.js) |
| Physics, measurements, right/wrong | deterministic code | none |

**Responsible use:**
- The reading is always shown before anything runs, and the student can correct every part of it. Low-confidence shapes (below 0.7) are flagged.
- The model never decides what is physically correct. The simulation measures the outcome, and follow-up questions and answers are written in code. If the tutor call fails, a built-in explanation is used and labelled as such. Every AI explanation is labelled "Explained by Gemini from Sketch Lab's measurements".
- Photos are flattened in the browser; only the flattened page is sent to the Gemini API. Sketch Lab stores nothing: there are no accounts and no database, and the server functions keep no copies. Google processes the request under the Gemini API terms; on the free tier Google may use the data to improve its products, and the app says so on the start screen.
- The Gemini key stays on the server (Vercel functions). A best-effort per-IP rate limit protects it.

## Accuracy

### Reading sketches (Gemini, held-out test set)

13 real sketches (pencil on lined notebook paper, phone photos), 68 hand-labeled shapes, split into 4 dev and 9 test sketches. Nothing was tuned after the dev scores were seen. Full method and every error: [`feasibility/README.md`](feasibility/README.md).

| Metric (test split, 9 sketches, 48 shapes) | Model only (used) | Model + OpenCV geometry |
| --- | --- | --- |
| Shapes found (recall) | 98% | 98% |
| Predicted shapes that are real (precision) | 98% | 98% |
| Shape-type accuracy | 98% | 98% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean box IoU | 0.91 | 0.80 |
| Median ramp angle error | 0.2° | 0.8° |
| Connections recovered | 96% | 96% |
| Sketches needing no correction | 7 / 9 | 7 / 9 |
| Median latency | 10.6 s | |

The same 13 sketches re-photographed five simulated ways (desk, steep angle, dim light, hard shadow, low-quality webcam): 94 to 99% recall in every condition. Page-corner detection is the weak link: found on 31 of 39 desk photos, 10 of them off by more than 2%. That is why the corners are shown and draggable.

**Caveats:** a small set, all drawn by one person on the same paper. The ground truth was labeled by Claude (Opus 5.5) from zoomed, gridded crops before any model output was produced. Its errors may correlate with Gemini's, and a human spot-check would strengthen these numbers.

### Physics (simulation vs textbook, on the real sample sketches)

Run `npm run validate` in `app/` to reproduce.

| Sketch | Setup | Simulated | Textbook | Difference |
| --- | --- | --- | --- | --- |
| test_4404 | ball rolling down a 32° ramp | 3.674 m/s² | (5/7) g sin θ = 3.672 m/s² | +0.07% |
| dev_4391 | ball rolling down a 33° ramp | 3.861 m/s² | 3.858 m/s² | +0.07% |
| test_4392 | 2 kg ball, 28° ramp | 3.244 m/s² | 3.243 m/s² | +0.06% |
| test_4392 | 1 kg ball, same ramp | 3.244 m/s² | 3.243 m/s² | +0.05% |
| dev_4394 | 2 kg pendulum, L = 2.70 m, released at 22° | 3.327 s | exact large-swing period 3.330 s | −0.08% |
| dev_4394 | 4 kg pendulum, L = 3.36 m, released at 41° | 3.800 s | 3.801 s | −0.02% |
| test_4403 | 2 kg pendulum, L = 3.51 m, 24° | 3.803 s | 3.805 s | −0.06% |
| test_4403 | 1 kg pendulum, L = 2.04 m, 41° | 2.956 s | 2.959 s | −0.13% |
| dev_4395 | pulley, 2M and M | 3.267 m/s² | g (m₁ − m₂)/(m₁ + m₂) = 3.267 m/s² | 0.00% |
| test_4398 | box on a 26° ramp, tied over a pulley to a hanging box | 4.515 m/s² | Newton's 2nd law with μ = 0.3 and the drawn rope angle: 4.509 m/s² | +0.15% |
| test_4399 | the same on a 28° ramp (rope drawn 6° off the slope) | 2.887 m/s² | 2.895 m/s² | −0.28% |
| test_4400 | box on two springs side by side | 0.998 s | 2π√(m/k) = 0.998 s | −0.01% |
| dev_4396 | box on one spring | 1.530 s | 1.530 s | 0.00% |
| test_4401 | box on two springs in a row | 1.694 s | 1.695 s | −0.05% |
| test_4397 | box on ice after a push: change in speed | 0.000 m/s² | 0 (first law) | |
| test_4397 | box sliding with μ = 0.3: deceleration | 2.940 m/s² | μ g = 2.940 m/s² | 0.00% |

Getting there took fixing several problems in the physics engine. Matter.js multiplies every body's rotational inertia by 4, builds circles from as few as 10 flat sides, and its friction depends on how far bodies overlap rather than on weight. Its rope constraints also leak energy. Sketch Lab sets the correct inertia, uses 48-sided balls, and applies textbook rolling and sliding friction itself. It applies each rope's exact tension before every step and then corrects drift, and its springs follow Hooke's law.

## Limitations

- **Vocabulary:** ramp, ball, box, ground, anchor (ceiling or wall), rope, pulley and spring only. Freeform shapes, arrows and text other than mass labels are ignored.
- **Not simulated yet:** boxes that tumble or tip (boxes on ropes, springs or slopes are kept at their drawn angle), a rope between two moving objects, and pulleys with more than two hanging ends. The app lists anything it leaves unsimulated.
- **Assumed values:**
  - 1 page pixel = 1 cm, so a drawing is a scene a few meters across.
  - Spring stiffness is never drawn. One k per sketch is assumed and shown on screen ("k = 20 N/m (assumed)").
  - Box friction is μ = 0.3, and balls roll without slipping with no rolling resistance.
  - Relative masses like "2M" use M = 1 kg.
  - With no mass written, mass comes from drawn area; arrows are shown without numbers.
- **Questions** exist only for the three templates above. When strings are drawn at different lengths, the pendulum question says so, and the outcome reflects the lengths.
- **Measured forces:** contact forces come from fitted accelerations. During a collision the normal force shows the weight-bearing part, and impulses in multi-body pile-ups are approximate.
- **Photos:** iPhone HEIC files open only in browsers that can decode them (Safari). Otherwise export as JPEG. Page detection fails when the page fills the photo; the student then drags the corners or uses the whole photo.
- **Evaluation size:** 13 sketches from one person (see the caveats above).

## Prior art

- **Augmented Physics** (UIST 2024): turns static textbook diagrams into interactive simulations. https://arxiv.org/abs/2405.18614
- **LivePhys** (2026): a "scan-to-play" framework for static physics problems. https://arxiv.org/pdf/2607.20990

Sketch Lab builds on this line of work. It differs in working from a student's own hand sketch on paper rather than printed diagrams, in animating the drawing itself (the student's pencil strokes are the moving objects), and in wrapping the simulation in a predict, observe, explain loop that diagnoses a specific misconception.

## Run it yourself

Requires Node 20+ and a Gemini API key (https://aistudio.google.com/apikey).

```bash
cd app
npm install
echo "GEMINI_API_KEY=your-key" > .env.local   # git-ignored; read by the dev server only
npm run dev                                   # http://localhost:5173
npm run validate                              # physics checks (needs Chrome; set CHROME=/path if not on macOS)
npm run build
```

**Deploy (Vercel):** import the repo, set the project root to `app/`, add `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`) as environment variables, and deploy. Vercel detects Vite. `app/api/*.ts` become serverless functions.

The parsing feasibility test (Python) lives in [`feasibility/`](feasibility/README.md) with its own setup steps.

## Repository layout

```
app/                 the web app (React 19, Vite, TypeScript)
  api/               serverless functions: parse.ts (sketch to scene), tutor.ts
  server/gemini.ts   shared Gemini REST call, rate limit
  src/capture/       photo loading, page detection and flattening (OpenCV.js), parse call
  src/Editor.tsx     correction screen
  src/physics.ts     scene to Matter.js world, ropes, pulleys, springs, friction
  src/sprites.ts     cutting pencil strokes out of the photo
  src/overlay.ts     force, velocity and impulse arrows, measured from the simulation
  src/predict.ts     misconception templates and their measurements
  src/tutor.ts       tutor call, follow-up questions, built-in fallback
  public/samples/    real sketches with their cached Gemini readings
feasibility/         the parsing accuracy test (Python, OpenCV, Gemini)
docs/BRIEF.md        the build brief
```

## Dependencies

React 19, Vite 8, TypeScript 6, Matter.js 0.20 (physics), OpenCV.js via `@techstark/opencv-js` (page detection), and the Google Gemini API. Development only: Playwright (headless screenshots and validation). Feasibility test: Python with OpenCV, NumPy, Pillow and `google-genai`.

Built with the help of Claude Code (Anthropic), which also labeled the feasibility ground truth (see the caveats above).
