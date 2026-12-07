# Sketch parsing feasibility: `gemini-3.8-flash`

Resolved model version: gemini-3.8-flash

13 sketches matching `*__desk`, 68 hand-labeled shapes.

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 94% | 93% |
| Predicted shapes that are real (precision) | 98% | 97% |
| Shape-type accuracy (of all labeled shapes) | 94% | 93% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean center error (% of page diagonal) | 0.3% | 1.0% |
| Mean box IoU of found shapes | 0.90 | 0.78 |
| Median ramp angle error | 0.3° | 1.2° |
| Connections recovered | 86% | 84% |
| Sketches needing no correction | 10 / 13 | 9 / 13 |
| Shapes where OpenCV geometry was used | n/a | 68% |
| Median model latency | 13.9s | 13.9s |

## By shape type (model + OpenCV)

| Type | Labeled | Found | Type correct | Median center error |
| --- | --- | --- | --- | --- |
| ramp | 6 | 100% | 100% | 0.5% |
| ball | 9 | 89% | 89% | 0.2% |
| box | 16 | 100% | 100% | 0.1% |
| rope | 7 | 86% | 86% | 1.6% |
| pulley | 3 | 100% | 100% | 0.2% |
| spring | 10 | 100% | 100% | 0.2% |
| anchor | 11 | 73% | 73% | 0.2% |
| ground | 6 | 100% | 100% | 3.4% |

## Per sketch

| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |
| --- | --- | --- | --- | --- | --- |
| dev_4391__desk | 3 | 3 | 3 | 0 | 0.1% / 0.2% |
| dev_4394__desk | 6 | 3 | 3 | 0 | 0.2% / 1.0% |
| dev_4395__desk | 4 | 5 | 4 | 0 | 0.1% / 0.2% |
| dev_4396__desk | 7 | 7 | 7 | 0 | 0.1% / 0.1% |
| test_4392__desk | 4 | 4 | 4 | 0 | 0.1% / 0.2% |
| test_4397__desk | 2 | 2 | 2 | 0 | 0.0% / 1.9% |
| test_4398__desk | 6 | 5 | 5 | 0 | 0.1% / 0.2% |
| test_4399__desk | 5 | 5 | 5 | 0 | 0.1% / 0.1% |
| test_4400__desk | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4401__desk | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4403__desk | 6 | 6 | 6 | 0 | 0.1% / 0.6% |
| test_4404__desk | 4 | 4 | 4 | 0 | 0.1% / 0.4% |
| test_4405__desk | 3 | 3 | 3 | 0 | 0.2% / 0.5% |
