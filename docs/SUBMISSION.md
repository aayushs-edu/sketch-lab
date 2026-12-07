# Devpost submission draft (paste and edit)

## Project name
Sketch Lab

## Tagline
Draw a physics problem on paper, predict what will happen, and watch your own drawing move.

## Inspiration
Students hold on to intuitive physics misconceptions for years: heavier things fall faster, a heavier pendulum swings faster, a moving object needs a force to keep moving. The most reliable way to change them is predict, observe, explain: commit to a prediction, see it fail, understand why. Simulations help, but nobody builds one for the problem a student just drew in their notebook.

## What it does
You sketch a setup on paper (ramp, balls, boxes, pendulums, a pulley, springs) and take a photo. Sketch Lab flattens the page, reads the drawing with Gemini, and shows exactly what it read so you can drag-correct anything. Then it asks one prediction question. Once you commit, your pencil strokes peel off the page and move with real physics, with gravity, normal force, friction, tension, spring force, velocity and impulse drawn on. If your prediction was wrong, the tutor names the misconception, explains the result using the measured numbers, and asks one follow-up question.

## Who it is for
Middle school, high school and intro college physics students, and their teachers (a quick demo from any student's own drawing).

## How we built it
- **Frontend:** React + Vite + TypeScript, deployed on Vercel. All physics and rendering run in the browser.
- **Capture:** OpenCV.js finds the page corners (shown and draggable), corrects perspective, and evens out the lighting.
- **Parsing:** Gemini (`gemini-3.8-flash`, pinned) with a structured-output schema limited to 8 shape types plus labels and connections, called from a Vercel function so the key stays secret.
- **Sprites:** each moving object's pencil strokes are cut out of the photo (grown from dark pencil, skipping notebook rules), and the hole is filled from nearby paper. Ropes and springs stretch and turn with their ends.
- **Physics:** Matter.js plus our own code. Matter's defaults were measurably wrong (4× rotational inertia, polygonal circles, overlap-based friction, rope constraints that leak energy). We replaced them with correct inertia, textbook rolling and sliding friction, an exact rope-tension solve, and Hooke's-law springs. Every primitive is within 0.3% of its textbook value on real sketches (`npm run validate`).
- **Measured overlays:** forces and velocities come from fits to the simulated motion, not from formulas; collisions are shown as impulses. A strobe trail (a faded copy every 0.1 s) turns each run into a multiple-exposure photo of the student's own drawing.
- **Tutor:** a second Gemini call explains a result the simulation already measured.

## How we use AI, responsibly
- Gemini does two things: it reads the sketch, and it writes the explanation.
- Gemini never decides what is correct. The simulation measures the outcome, and the follow-up questions and their answers are written in code.
- The model gets the misconception template and the measured numbers, and is told to use only those numbers. A built-in explanation takes over if the call fails, and every AI explanation is labelled as such.
- The reading is always shown before anything runs. Low-confidence shapes are flagged, and every shape can be corrected.
- Photos are flattened in the browser; only the flattened page goes to the Gemini API. Nothing is stored and there are no accounts.

## Accuracy (real numbers)
- **Parsing:** 9 held-out real sketches (48 shapes) gave 98% of shapes found, 98% type accuracy and box IoU 0.91. 7 of 9 needed no correction. Median latency was 10.6 s, at about $0.006 per sketch.
- **Robustness:** across 5 simulated capture conditions, 94 to 99% of shapes were found.
- **Physics:** every primitive is within 0.3% of its textbook value.
- **Caveats:** a small set drawn by one person, and the ground truth was labeled by Claude, not a human. Details are in the README.

## Challenges
Making the pencil itself move: separating a ball's strokes from the ramp line it touches and from notebook rules, and filling the hole so it doesn't look cut out. Then getting a game physics engine to give classroom-correct answers, because a misconception tool that gets the physics wrong does harm.

## Accomplishments
A student's own drawing becomes a measured physics demo in about 15 seconds, and the measurements match textbook physics to within 0.3%.

## What we learned
Test riskiest-first. A held-out parsing test before any UI showed that the model alone beat model + OpenCV geometry, and that page detection, not the AI, was the weak link. That is why page corners are draggable.

## What's next
More misconception templates (for example a spring's period depending on mass, or the tension in a pulley rope), boxes that tip and tumble, and a teacher mode for projecting a student's sketch.

## Limitations and dependencies
See the README sections "Limitations" and "Dependencies":
- Vocabulary of 8 shapes.
- Assumed spring stiffness, friction and scale, all shown on screen.
- Three question templates.
- HEIC photos open only in Safari.
- External dependencies: Google Gemini API, Matter.js, OpenCV.js, React, Vite and Vercel.

## Prior art
Augmented Physics (UIST 2024) and LivePhys (2026) turn printed diagrams into simulations. Sketch Lab works from the student's own hand sketch, animates the drawing itself, and adds a predict, observe, explain loop.

## Links
- Demo: https://sketch-lab-opal.vercel.app (no login; try a sample or upload a photo)
- Repo: https://github.com/aayushs-edu/sketch-lab
- Video: _link_
