"""Primitive vocabulary shared by the parser, refiner, labeler and scorer."""

SHAPE_TYPES = ["ramp", "ball", "box", "rope", "pulley", "spring", "anchor", "ground"]

# rope/spring: connector shape `from` attaches to object `to`.
# pivot: object `from` is pinned to `to` (e.g. a pulley axle to an anchor).
CONNECTION_KINDS = ["rope", "spring", "pivot"]
