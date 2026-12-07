# Sketch parsing feasibility: `gemini-3.8-flash`

Resolved model version: gemini-3.8-flash

13 sketches matching `*__webcam`, 68 hand-labeled shapes.

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 99% | 97% |
| Predicted shapes that are real (precision) | 100% | 99% |
| Shape-type accuracy (of all labeled shapes) | 99% | 94% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean center error (% of page diagonal) | 0.2% | 0.4% |
| Mean box IoU of found shapes | 0.89 | 0.83 |
| Median ramp angle error | 2.4° | 2.4° |
| Connections recovered | 97% | 89% |
| Sketches needing no correction | 12 / 13 | 10 / 13 |
| Shapes where OpenCV geometry was used | n/a | 23% |
| Median model latency | 12.8s | 12.8s |

## By shape type (model + OpenCV)

| Type | Labeled | Found | Type correct | Median center error |
| --- | --- | --- | --- | --- |
| ramp | 6 | 100% | 100% | 0.1% |
| ball | 9 | 100% | 100% | 0.2% |
| box | 16 | 100% | 100% | 0.1% |
| rope | 7 | 100% | 100% | 0.2% |
| pulley | 3 | 100% | 100% | 0.3% |
| spring | 10 | 100% | 90% | 0.2% |
| anchor | 11 | 82% | 73% | 0.2% |
| ground | 6 | 100% | 100% | 0.1% |

Type confusions (truth -> predicted): anchor -> spring ×1, spring -> anchor ×1

## Per sketch

| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |
| --- | --- | --- | --- | --- | --- |
| dev_4391__webcam | 3 | 3 | 3 | 0 | 0.1% / 0.1% |
| dev_4394__webcam | 6 | 6 | 6 | 0 | 0.2% / 0.2% |
| dev_4395__webcam | 4 | 4 | 4 | 0 | 0.1% / 0.1% |
| dev_4396__webcam | 7 | 7 | 7 | 0 | 0.2% / 0.3% |
| test_4392__webcam | 4 | 4 | 4 | 0 | 0.1% / 0.1% |
| test_4397__webcam | 2 | 2 | 2 | 0 | 0.1% / 0.1% |
| test_4398__webcam | 6 | 5 | 5 | 0 | 0.2% / 0.2% |
| test_4399__webcam | 5 | 5 | 5 | 0 | 0.3% / 0.3% |
| test_4400__webcam | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4401__webcam | 9 | 9 | 9 | 0 | 0.1% / 0.1% |
| test_4403__webcam | 6 | 6 | 6 | 0 | 0.1% / 0.4% |
| test_4404__webcam | 4 | 4 | 4 | 0 | 0.1% / 0.1% |
| test_4405__webcam | 3 | 3 | 3 | 0 | 0.1% / 0.1% |
