# Sketch parsing feasibility: `gemini-3.8-flash`

Resolved model version: gemini-3.8-flash

4 sketches matching `dev_*`, 20 hand-labeled shapes.

| Metric | Model only | Model + OpenCV |
| --- | --- | --- |
| Shapes found (recall) | 100% | 100% |
| Predicted shapes that are real (precision) | 95% | 95% |
| Shape-type accuracy (of all labeled shapes) | 100% | 100% |
| Median center error (% of page diagonal) | 0.1% | 0.2% |
| Mean center error (% of page diagonal) | 0.1% | 0.5% |
| Mean box IoU of found shapes | 0.89 | 0.83 |
| Median ramp angle error | 5.1° | 5.1° |
| Connections recovered | 100% | 100% |
| Sketches needing no correction | 3 / 4 | 3 / 4 |
| Shapes where OpenCV geometry was used | n/a | 65% |
| Median model latency | 14.0s | 14.0s |

## By shape type (model + OpenCV)

| Type | Labeled | Found | Type correct | Median center error |
| --- | --- | --- | --- | --- |
| ramp | 1 | 100% | 100% | 0.1% |
| ball | 3 | 100% | 100% | 0.2% |
| box | 5 | 100% | 100% | 0.1% |
| rope | 3 | 100% | 100% | 0.2% |
| pulley | 1 | 100% | 100% | 0.4% |
| spring | 2 | 100% | 100% | 0.2% |
| anchor | 4 | 100% | 100% | 0.1% |
| ground | 1 | 100% | 100% | 3.3% |

## Per sketch

| Sketch | Labeled | Predicted | Found | Type errors | Median center err (model / hybrid) |
| --- | --- | --- | --- | --- | --- |
| dev_4391 | 3 | 3 | 3 | 0 | 0.1% / 0.2% |
| dev_4394 | 6 | 6 | 6 | 0 | 0.2% / 0.2% |
| dev_4395 | 4 | 5 | 4 | 0 | 0.0% / 0.2% |
| dev_4396 | 7 | 7 | 7 | 0 | 0.2% / 0.2% |
