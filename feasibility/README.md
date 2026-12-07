# Sketch parsing feasibility test

The question this test answers, before any UI is built: **can we read a student's paper sketch well
enough to simulate it?** It compares two approaches on real photos against hand-labeled ground truth:

- **Model only:** Gemini returns shape types and positions.
- **Model + OpenCV (hybrid):** keep Gemini's types and re-measure geometry from the ink
  (circle fit for balls and pulleys, edge snapping for boxes, line detection for ramps, ropes and ground).

The numbers end up on the honesty slide and in the main README, so they must come from real sketches.

## Setup

```bash
cd feasibility
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
export GEMINI_API_KEY=...              # from https://aistudio.google.com/apikey
.venv/bin/python run.py list-models    # pick a specific model id and pin it:
export GEMINI_MODEL=<model id>
```

Smoke test with no key and no photos (synthetic sketch, fake predictions; checks the plumbing only):

```bash
.venv/bin/python make_synthetic.py
.venv/bin/python run.py all --data data/smoke --model fake-jittered-labels
```

## 1. Draw 20 sketches

Use ordinary printer paper and a pencil, drawn the way a student would, without extra care.
Name the photos `dev_01` … `dev_06` and `test_01` … `test_14`. The **dev** sketches are the only ones
we look at while tuning OpenCV settings; the **test** sketches are scored once tuning is done, and
those are the numbers we report.

| # | Scene | Count |
| --- | --- | --- |
| 1 | Ramp, ball at the top, box at the bottom (the hero shot) | 4 |
| 2 | Two balls of clearly different sizes on one ramp, one labeled "heavy" or "2 kg" | 3 |
| 3 | Pendulum: ceiling anchor, string, bob (one sheet with two pendulums of different mass) | 3 |
| 4 | Pulley hung from the ceiling, rope over it, a box on each side | 3 |
| 5 | Spring from a ceiling or wall to a box or ball (vertical and horizontal) | 3 |
| 6 | Box on flat ground with a push arrow (the model should ignore the arrow) | 1 |
| 7 | Box on a ramp, roped over a pulley at the top to a hanging box | 1 |
| 8 | Deliberately rushed, messy version of any scene above | 1 |
| 9 | Busy scene with six or more objects | 1 |

Spread these across dev and test so that each split has every scene type. Vary the inputs on purpose:
two sheets in pen or marker, a few lightly drawn in pencil, three photos in poor light, and a few taken
at a noticeable angle.

**Photo tips:** fit the whole sheet in the frame with some desk showing around it, on a darker surface
than the paper, and avoid hard shadows across the page. HEIC from an iPhone is fine; it is converted
automatically.

Put the photos in `data/photos/`.

The original phone photos (and `data/augmented/photos/`, the capture-condition variants made from them) are not in
the public repo, to keep it small and keep photo metadata private; they are available on request. Everything
downstream of them (flattened pages, labels, predictions, results) is committed.

## 2. Flatten

```bash
.venv/bin/python run.py flatten
```

Check `data/flat/`: each `<name>.jpg` should be the page alone, seen from straight above. A line that
says `NO PAGE OUTLINE` means that photo needs retaking (or the page filled the whole frame).
`<name>.ink.png` shows which pixels count as pencil strokes.

## 3. Label the ground truth

```bash
.venv/bin/python labeler_server.py      # then open http://127.0.0.1:8765
```

Drag a box around every object, tight to the strokes. For a ramp, then click the high end and the low
end of the sloped surface. Select a rope or spring, press `r` or `s`, and click each thing it attaches
to. Label before looking at any model output, so the ground truth is not biased toward the model.

## 4. Run and score

```bash
.venv/bin/python run.py parse                    # calls Gemini once per sketch; responses are cached
.venv/bin/python run.py score --labels 'dev_*'   # look at these while tuning refine.py
.venv/bin/python run.py score --labels 'test_*'  # the numbers we report
```

Each run writes `data/results/<model>/<split>/report.md`, `results.json`, and `overlays/`
(green = ground truth, red = model only, orange = hybrid).

## Decision gate

Adopt the hybrid for the app if it clearly beats model-only on position (median center error and box
IoU) on the test split. If shape-type accuracy itself is poor (below about 85%), fix the prompt or
the vocabulary before building UI, because drag-to-correct can fix a position more easily than a
wrong type. Record the test-split table either way; it goes on the honesty slide.

## Metrics

- **Matching** ignores type: each labeled shape is paired with the predicted shape whose box overlaps
  it most (IoU ≥ 0.1, greedy). A wrong type therefore counts as a type error, not a miss. Thin shapes
  (ropes, ground lines) are padded to 3% of the page diagonal before computing IoU.
- **Shape-type accuracy** = correctly typed matches ÷ all labeled shapes.
- **Center error** is the distance between box centers as a percentage of the page diagonal
  (1% ≈ 2.8 mm on a letter page).
- **Sketches needing no correction**: every shape found and correctly typed, with no extra shapes.
- **Connections recovered**: labeled rope, spring or pivot links whose two ends were both found and linked
  with the same kind.

## Results (2026-11-29, `gemini-3.8-flash`)

**13 real sketches** (pencil on lined notebook paper, phone photos, page filling the frame,
erased sketches and back-page writing showing through), **68 labeled shapes**. Split: 4 dev
(`dev_*`) and 9 held-out test (`test_*`). Nothing was tuned after the dev scores were seen.

Held-out test split (9 sketches, 48 shapes):

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 98% | 98% |
| Predicted shapes that are real (precision) | 98% | 98% |
| Shape-type accuracy | 98% | 98% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean box IoU of found shapes | 0.91 | 0.80 |
| Median ramp angle error | 0.2° | 0.8° |
| Connections recovered | 96% | 96% |
| Sketches needing no correction | 7 / 9 | 7 / 9 |
| Median model latency | 10.6 s | 10.6 s |

Dev split (4 sketches, 20 shapes): model only 100% recall, 95% precision, 100% type accuracy,
IoU 0.89; hybrid IoU 0.83. Full tables: `data/results/gemini-3.8-flash/{dev,test}/report.md`.

**Decision: use the model's geometry; drop OpenCV geometry refinement.** The hybrid was worse on
both splits. On real sketches it locks onto one strand of a rope that wraps a pulley, an inner edge
of a box drawn as a cube, or one fragment of a ground line. OpenCV stays in the pipeline for what it
is good at here: removing notebook rules and faint erased marks from the ink mask (needed for sprite
cut-outs).

**Every error, for the honesty slide:**
- `dev_4395`: the model added a ceiling anchor that is actually a notebook rule line touching the pulley.
- `test_4392`: the model read a short stroke joining two touching balls as a rope between them
  (confidence 0.85); the label treats it as a contact mark. Arguably ambiguous.
- `test_4398`: the label has a small bracket holding the pulley as an anchor; the model pinned the
  pulley to the ramp instead (physically equivalent, but scored as a miss).
- Ramp angle on `dev_4391` (a ramp drawn as a 3D wedge) is off by 5°, because the model and the
  label picked different edges of the wedge's slanted face.

**Caveats:**
- Small set: 13 sketches, all drawn by one person on the same notebook paper.
- **Ground truth was labeled by Claude (Opus 5.5)**, by reading pixel coordinates off gridded,
  zoomed crops of each page, before any model output was generated and without using OpenCV
  output. It is still a vision model labeling, so its errors may correlate with Gemini's; a human
  spot-check of the labels (`labeler_server.py`) would strengthen these numbers.
- Matching is IoU-based on boxes; it does not check fine geometry such as spring length.

**Cost:** 13 calls used 18.6k input, 6.7k output and 9.2k thinking tokens, about $0.074 in total
($0.0057 per sketch at $0.75 / $3.75 per million input / output tokens).

**Preprocessing changes this test forced** (all in `flatten.py`):
- Page outline detection now requires a darker surface outside the outline; otherwise rectangles
  formed by drawn lines were mistaken for the page and the drawing was cropped.
- The ink mask normalizes each color channel against the paper and keeps only strokes darker than
  160 after normalization, which removes blue rules, the red margin and erased sketches.

## Simulated capture conditions (2026-11-29)

`augment.py` re-photographs each of the 13 real sketches five ways: on a desk with mild perspective
(`desk`), strong perspective (`angle`), dim noisy light (`dim`), a hard shadow across the page
(`shadow`), and a small, blurry, JPEG-compressed webcam frame (`webcam`). Labels are carried through
the known capture transform and the transform the flattening step actually found, so no new
labeling was needed. **These are not new sketches**: style and content are unchanged, so this
measures robustness to how the photo is taken, not to who drew it. Report it separately from the
real-photo numbers. 65 Gemini calls, about $0.37.

Model-only parsing (`gemini-3.8-flash`), 13 sketches per condition:

| Metric | desk | angle | dim | shadow | webcam |
| --- | --- | --- | --- | --- | --- |
| Shapes found | 94% | 99% | 99% | 99% | 99% |
| Precision | 98% | 99% | 100% | 99% | 100% |
| Type accuracy | 94% | 99% | 99% | 99% | 99% |
| Median center error | 0.1% | 0.1% | 0.1% | 0.1% | 0.1% |
| Mean IoU | 0.90 | 0.90 | 0.90 | 0.89 | 0.89 |
| Median ramp angle error | 0.3° | 0.5° | 0.7° | 0.4° | 2.4° |
| Connections | 86% | 97% | 95% | 97% | 97% |
| Sketches needing no correction | 10/13 | 11/13 | 12/13 | 11/13 | 12/13 |

**Parsing is robust to capture conditions; the page-finding step is the weak link.** The only real
drop (`desk`, 94%) comes from one photo where the page outline was found badly (corners 14% off), so
the flattened crop cut off a pendulum and three shapes were lost. The other errors are the same
label-ambiguity cases as on the real photos.

**Page outline detection** on the 39 photos with desk visible: found on 31 (3 of the 8 misses had a
page corner outside the frame, where falling back to the full frame is correct); median corner error
0.35% of the photo diagonal, but 10 of the 31 were off by more than 2%. No false outlines on the 26
desk-free variants or on the 13 real photos. **Implication for the app:** show the detected page
corners and let the student drag them before parsing, the same "show what we read, let them fix it"
rule as for shapes.

Changes to `flatten.py` this forced: edges are searched in brightness and color saturation (paper
and light wood differ more in color than in brightness), outlines are ranked by hull area so a small
gap does not hide the page, a quad must have all corners inside the frame, and "paper inside only"
compares a paper-likeness score (bright and colorless) inside versus just outside the outline.

## Outside sketch sources checked

**SketchJudge** (arXiv 2601.06944) has 233 student physics sketches, downloadable from a Google
Drive link in https://github.com/yuhangsu82/SketchJudge. The physics items are described as
"circuit diagrams, vector reasoning, and force analysis", with no mention of ramps, pulleys or
springs, and the repository's Apache-2.0 license may cover only the code. Not used: likely little
overlap with our shape vocabulary and unclear rights to show the images publicly.
