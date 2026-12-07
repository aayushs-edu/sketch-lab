# Sketch parsing feasibility: `gemini-3.8-flash`

Resolved model version: gemini-3.8-flash

13 sketches matching `*__angle`, 68 hand-labeled shapes.

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 99% | 99% |
| Predicted shapes that are real (precision) | 99% | 99% |
| Shape-type accuracy (of all labeled shapes) | 99% | 99% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean center error (% of page diagonal) | 0.3% | 0.7% |
| Mean box IoU of found shapes | 0.90 | 0.81 |
| Median ramp angle error | 0.5° | 1.4° |
| Connections recovered | 97% | 97% |
| Sketches needing no correction | 11 / 13 | 11 / 13 |
| Shapes where OpenCV geometry was used | n/a | 64% |
| Median model latency | 13.4s | 13.4s |

## By shape type (model + OpenCV)

| Type | Labeled | Found | Type correct | Median center error |
| --- | --- | --- | --- | --- |
| ramp | 6 | 100% | 100% | 0.8% |
| ball | 9 | 100% | 100% | 0.2% |
| box | 16 | 100% | 100% | 0.1% |
| rope | 7 | 100% | 100% | 0.7% |
| pulley | 3 | 100% | 100% | 0.5% |
| spring | 10 | 100% | 100% | 0.2% |
| anchor | 11 | 91% | 91% | 0.1% |
| ground | 6 | 100% | 100% | 0.8% |

## Per sketch

| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |
| --- | --- | --- | --- | --- | --- |
| dev_4391__angle | 3 | 3 | 3 | 0 | 0.1% / 0.3% |
| dev_4394__angle | 6 | 6 | 6 | 0 | 0.2% / 0.2% |
| dev_4395__angle | 4 | 4 | 4 | 0 | 0.1% / 0.3% |
| dev_4396__angle | 7 | 7 | 7 | 0 | 0.2% / 0.2% |
| test_4392__angle | 4 | 5 | 4 | 0 | 0.1% / 0.2% |
| test_4397__angle | 2 | 2 | 2 | 0 | 0.1% / 0.2% |
| test_4398__angle | 6 | 5 | 5 | 0 | 0.1% / 0.4% |
| test_4399__angle | 5 | 5 | 5 | 0 | 0.1% / 0.5% |
| test_4400__angle | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4401__angle | 9 | 9 | 9 | 0 | 0.1% / 0.3% |
| test_4403__angle | 6 | 6 | 6 | 0 | 0.1% / 0.2% |
| test_4404__angle | 4 | 4 | 4 | 0 | 0.0% / 0.1% |
| test_4405__angle | 3 | 3 | 3 | 0 | 0.1% / 0.5% |
