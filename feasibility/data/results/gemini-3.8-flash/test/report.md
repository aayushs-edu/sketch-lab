# Sketch parsing feasibility: `gemini-3.8-flash`

Resolved model version: gemini-3.8-flash

9 sketches matching `test_*`, 48 hand-labeled shapes.

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 98% | 98% |
| Predicted shapes that are real (precision) | 98% | 98% |
| Shape-type accuracy (of all labeled shapes) | 98% | 98% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean center error (% of page diagonal) | 0.3% | 0.9% |
| Mean box IoU of found shapes | 0.91 | 0.80 |
| Median ramp angle error | 0.2° | 0.8° |
| Connections recovered | 96% | 96% |
| Sketches needing no correction | 7 / 9 | 7 / 9 |
| Shapes where OpenCV geometry was used | n/a | 64% |
| Median model latency | 10.6s | 10.6s |

## By shape type (model + OpenCV)

| Type | Labeled | Found | Type correct | Median center error |
| --- | --- | --- | --- | --- |
| ramp | 5 | 100% | 100% | 1.0% |
| ball | 6 | 100% | 100% | 0.2% |
| box | 11 | 100% | 100% | 0.1% |
| rope | 4 | 100% | 100% | 1.4% |
| pulley | 2 | 100% | 100% | 0.1% |
| spring | 8 | 100% | 100% | 0.2% |
| anchor | 7 | 86% | 86% | 0.2% |
| ground | 5 | 100% | 100% | 3.8% |

## Per sketch

| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |
| --- | --- | --- | --- | --- | --- |
| test_4392 | 4 | 5 | 4 | 0 | 0.1% / 0.2% |
| test_4397 | 2 | 2 | 2 | 0 | 0.1% / 0.3% |
| test_4398 | 6 | 5 | 5 | 0 | 0.0% / 0.2% |
| test_4399 | 5 | 5 | 5 | 0 | 0.1% / 0.1% |
| test_4400 | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4401 | 9 | 9 | 9 | 0 | 0.2% / 0.2% |
| test_4403 | 6 | 6 | 6 | 0 | 0.2% / 0.2% |
| test_4404 | 4 | 4 | 4 | 0 | 0.1% / 0.1% |
| test_4405 | 3 | 3 | 3 | 0 | 0.1% / 0.4% |
