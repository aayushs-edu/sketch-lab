# Sketch parsing feasibility: `gemini-3.8-flash`

Resolved model version: gemini-3.8-flash

13 sketches matching `*__dim`, 68 hand-labeled shapes.

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 99% | 96% |
| Predicted shapes that are real (precision) | 100% | 97% |
| Shape-type accuracy (of all labeled shapes) | 99% | 96% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean center error (% of page diagonal) | 0.3% | 0.7% |
| Mean box IoU of found shapes | 0.90 | 0.77 |
| Median ramp angle error | 0.7° | 0.5° |
| Connections recovered | 95% | 81% |
| Sketches needing no correction | 12 / 13 | 10 / 13 |
| Shapes where OpenCV geometry was used | n/a | 71% |
| Median model latency | 13.8s | 13.8s |

## By shape type (model + OpenCV)

| Type | Labeled | Found | Type correct | Median center error |
| --- | --- | --- | --- | --- |
| ramp | 6 | 100% | 100% | 1.1% |
| ball | 9 | 100% | 100% | 0.2% |
| box | 16 | 100% | 100% | 0.2% |
| rope | 7 | 86% | 86% | 0.8% |
| pulley | 3 | 100% | 100% | 0.4% |
| spring | 10 | 90% | 90% | 0.3% |
| anchor | 11 | 91% | 91% | 0.1% |
| ground | 6 | 100% | 100% | 1.5% |

## Per sketch

| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |
| --- | --- | --- | --- | --- | --- |
| dev_4391__dim | 3 | 3 | 3 | 0 | 0.2% / 0.7% |
| dev_4394__dim | 6 | 6 | 6 | 0 | 0.2% / 0.2% |
| dev_4395__dim | 4 | 4 | 4 | 0 | 0.1% / 0.2% |
| dev_4396__dim | 7 | 7 | 7 | 0 | 0.1% / 0.2% |
| test_4392__dim | 4 | 4 | 4 | 0 | 0.1% / 0.5% |
| test_4397__dim | 2 | 2 | 2 | 0 | 0.1% / 0.7% |
| test_4398__dim | 6 | 5 | 5 | 0 | 0.1% / 0.4% |
| test_4399__dim | 5 | 5 | 5 | 0 | 0.1% / 0.6% |
| test_4400__dim | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4401__dim | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4403__dim | 6 | 6 | 6 | 0 | 0.2% / 0.2% |
| test_4404__dim | 4 | 4 | 4 | 0 | 0.0% / 0.8% |
| test_4405__dim | 3 | 3 | 3 | 0 | 0.1% / 0.4% |
