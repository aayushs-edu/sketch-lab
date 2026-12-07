# Demo video: shot list (about 2 minutes)

Record every shot from the **deployed** build, as real app output (rules: never fake a shot). Use a screen recorder (QuickTime: File > New Screen Recording, or OBS) at 1440×900 or 1920×1080, with the browser zoomed to 100%. For phone shots, record the phone screen, or film the paper with a second phone.

URL tricks (all real app output, no edits):
- `?sample=<id>&lab&clean` shows only the page, with no panels (for the hook shot); click nothing, and add `&autorun=1500` so it starts after 1.5 s.
- `?sample=<id>&lab` opens straight on the predict screen.
- `&speed=0.25` starts in slow motion (0.1, 0.25, 0.5, 1 or 2); the stage shows a "0.25× slow motion" badge, so the recording stays honest. Use it for the springs.
- Sample ids: `test_4404` ball and box, `test_4392` two balls, `dev_4394` pendulums, `dev_4395` pulley, `test_4400` springs, `test_4397` box on floor, `test_4398` box on a ramp over a pulley.

Draw these before recording, in **dark pencil or pen**, on white paper, with the whole sheet in frame on a darker table:
1. **Hero:** a ramp, a ball at the top, a box on the floor in front of the ramp, with a ground line.
2. **Two balls:** one ramp, a big ball labelled "2 kg" near the top and a small ball labelled "1 kg" a bit lower, not touching.
3. **Pendulums:** a ceiling line with two strings of the **same length**, bobs labelled "1 kg" and "3 kg", both pulled aside about 30°.
4. Optional montage sketches: a pulley with "2M" and "M", a box hanging from a spring.

| Time | Shot | How |
| --- | --- | --- |
| 0:00–0:20 | **Hook, no narration.** The hero sketch on paper; the drawn ball peels off and rolls down the drawn ramp into the box. | Upload the hero photo, confirm the reading, then reopen it full screen. Or film the paper, cut to `?...&lab&clean&autorun=1500` for a sample. Keep the vectors and the strobe trail on: they read as "a physics demo". Hold the last frame for 2 s: the finished strobe trail is the closing image and a good thumbnail. |
| 0:20–0:35 | The problem: "Students carry physics misconceptions for years. Simulations help, but nobody builds one for their own homework problem." | Voice over the start screen. |
| 0:35–1:05 | Photograph sketch 2 with a phone (or the webcam). Show the page-corner screen, then **Check**: Gemini's reading drawn on the page, one drag to fix something. Then the question: tap **"The heavier ball (2 kg)"**. | Real upload on the deployed site. |
| 1:05–1:25 | Both drawn balls roll, with force arrows; point out that their strobe copies stay side by side (same acceleration); the result card says they sped up at the same rate; the tutor names "heavier objects fall or roll faster" and asks the bowling-ball follow-up; tap the answer. | Same session. |
| 1:25–1:45 | Fast montage: pendulums (same length, different masses: same period), the pulley, the springs, the box pushed on ice. | Samples or your own sketches; speed up 2x in the editor if needed and say so on screen. |
| 1:45–2:00 | **Honesty slide:** the vocabulary; parsing accuracy on 9 held-out sketches (98% shapes found, 98% type accuracy, 7/9 needed no correction); physics within 0.3% of textbook values; prior art (Augmented Physics, LivePhys); limitations. | A slide built from the README tables. |

Things to say plainly (rigor counts for this judge): "Gemini reads the sketch and writes the explanation; whether you were right is measured by the simulation, not decided by the AI"; "the numbers are from our own test of 13 sketches, all drawn by one person".
