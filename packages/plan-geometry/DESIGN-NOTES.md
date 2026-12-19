# Design notes

Why the code is the way it is, keyed by concept: each reading of the spec this
package relies on, each limit and constant, with its reason. Kept to what a
maintainer needs before changing the thing a section describes.

## Building

The package builds with `npm run build` (`tools/build.mjs`) and has no
`prepare` script. npm runs a `file:`-linked package's `prepare` before the
links between packages exist and without its devDependencies, so a project
that depends on these packages builds them from its own `prepare` instead, in
dependency order (see `svg-renderer/tools/build-all.mjs`).

## Tests

`npm test` runs each file in `test/suites/` on its own with Node's test runner
and reads its TAP output. A file passes only if every leaf test passed, none
was skipped, todo or cancelled, and it ran at least the number of tests
`test/expected-counts.json` gives it. Anything the runner cannot read counts as
not run, which fails the run: exit 0 pass, 1 fail, 2 did not run.

## Inputs

The package takes plain wall lines (id, start, end, `leftWidth`,
`rightWidth`, `filled`), connections as OpenFloorPlan states them, the plan's
separator ids, and gaps (wall id, centre distance from `start`, width). It
never reads a file format, so any wall model can call it. Construction
(solid or open) changes nothing here: an open wall is passed with
`filled: false`, as is a wall hidden in the view, which still joins.

## Joints

- **Links come from stated connections,** never from equal coordinates.
  A connection stated on either wall applies to both; one stated twice
  counts once.
- **Link limit:** linked ends further apart than max(the thicker wall's
  thickness, 0.01 m) are not joined, at corners and at Ts (for a T, from the
  end to the other wall's segment). The 0.01 m floor lets zero-width walls
  join.
- **A joint** is a connected group of corner links. Its point P is the mean
  of its ends, and **each joined end moves to P** before anything else, so P
  lies on every member's reference line. Without the move, a mean point can
  fall outside a thin wall's strip and a divider then leaves its pair's
  wedge. A move over 1e-6 m is noted. A gap is still placed from the wall's
  own `start` as given, then taken onto the moved line.
- **An end with both a corner and a T** keeps the corner; a second T at one
  end is ignored. Both are noted.
- **Two walls leaving a joint in the same direction** (within 1e-9 rad, on
  the moved lines): the later one in input order leaves the joint and its
  end is square. If it is also joined to the same wall at its other end, it
  is a doubled wall and leaves that joint too, so both copies are drawn
  free and outlined, never one hidden inside the other with no stroke. A
  joint left with one end dissolves and that end does not move; a joint
  that keeps two or more takes the mean of those left as its point. The
  test runs after the move because two walls joined at both ends become
  exactly parallel once their ends meet, whatever they were before. It runs
  in passes, each linear in the plan (every run of same-direction ends in
  every joint at once, a doubled wall's other joint found through an index),
  never one removal per rescan, which is quadratic: 10,000 doubled pairs
  would take minutes. A further pass is needed only when moving a joint's
  point brings two directions together; passes are capped at four, and any
  pair still coincident joins as a degenerate pair, which does not throw.
- **Both ends of one wall at one joint:** both leave it, square.
- **Connections to a wall not on the plan** (cross-level joins) are ignored;
  to a separator, the end is left square; both noted.

## Dividers and end regions

Walls at a joint are sorted by the angle of their direction away from P.
Each neighbouring pair (k, k+1, counter-clockwise) gets one divider, a ray
from P. Wall k's region is swept counter-clockwise from divider (k-1, k) to
divider (k, k+1): regions are assigned by sorted order, never by which one
"contains" the wall's direction, which is ambiguous when a divider runs along
a wall (any zero facing width).

- **Mitre:** M is where the two faces that face each other meet: the first
  wall's counter-clockwise face and the second's clockwise face, paired by
  geometry, never by the names left and right (walls meeting head to head
  would pair opposite faces). The divider runs through M.
- **Both facing widths 0** (|PM| <= 1e-9 m, every inner corner of
  face-measured external walls): the divider is the bisector of the pair's
  wedge. Neither strip enters that wedge, so the direction never shows:
  every path and face end on that side is P, and the code keeps no
  direction for it.
- **Collinear (a step):** the pair is within 3° of straight, or within 6° of
  straight with |PM| over 10 × the thicker thickness. At a two-wall joint
  this is decided once for the joint: if either pair qualifies, both step,
  so near-straight walls never taper on one side and step on the other. At
  three or more walls it is decided per pair. The divider is the ray from P, into the
  pair's wedge, perpendicular to the mean of the first direction and the
  reverse of the second. At a two-wall joint the two rays make the step
  line. OpenFloorPlan gives no tolerance; without one, near-straight walls of
  unequal widths taper over metres.
- **Bevel:** on the convex side (the pair's wedge wider than 180°), when
  |PM| exceeds 10 × the thicker thickness, the divider is cut by a line
  perpendicular to it at that distance; each wall's corner is where the
  divider meets the cut. The rule's further condition, that the divider
  make more than 90° with both walls' directions (else step), always holds
  there: on the convex side M = P + w·n + λ·d with λ <= 0 for each wall
  (w its facing width, n its facing normal, d its direction), so the
  divider never points ahead of either wall, and λ = 0 would make |PM| = w,
  under the bevel distance. So the code has no step branch for it. The
  concave side keeps its mitre however long.
- **T end:** the region beyond the other wall's near face, a straight end;
  the near face is on the side of the joining wall's far end (its midpoint
  if the far end is on the other wall's line). The other wall is unchanged.
  Within 3° of parallel, or running toward the other wall, the end is
  square and noted.
- **Free end:** the perpendicular at the end point.

## Polygons

Within its strip (the band between its faces) each end region is bounded by
a path from one face to the other that never runs backwards across the
strip, so it is a function t = f(s) in the wall's frame (t along, s across).
The polygon is the set between the start's function and the end's, which is
always a simple polygon or several: the closure of the interior of strip ∩
both regions. A boundary running along a face (a zero facing width) adds no
area and is left out. Coincident vertices, zero-area spikes and vertices on a
straight run are removed, within 1e-9 m; a joint's point that lies on a
straight edge is therefore not a vertex.

Rings are counter-clockwise (y up) and start at the vertex least far along
the wall from its start, the rightmost on a tie (within 1e-9 m). Several
rings (gaps) are in the same order.

**A wall with corners at both ends is never left empty:** both functions
pass through the reference line at t = 0 and t = L, so the region keeps
width there. Only T ends can leave nothing; such a wall is dropped and
noted.

**Zero total width** (at most 1e-9 m): drawn as its line, from the further
in of its two face ends at each joint. The two can differ: a line leaving a
thick wall's corner has one face meeting the near face and the other the
far one, and the line starts at the near one.

## Face ends

A face's end at a joint is the M of the pair it faces, or where it meets the
cut if that pair is bevelled, or where it meets the step ray if the pair
steps; at a T, where it meets the near face; at a free end, the
perpendicular. This follows OpenFloorPlan's "extended or trimmed until it
meets the matching face", which differs from where the face leaves the
polygon when the face lies along a divider. A face whose start-side end is
not before its end-side end has no extent: "none" (a nib's swallowed face).
A dropped wall has no face ends. Gaps do not change face ends.

## Gaps

A gap cuts the polygon between the perpendiculars at centre ± width/2.
Overlapping gaps are cut as their union; each keeps its own frame. A gap
past an end of the reference line, or into a joined end (beyond where both
faces are full), is cut as given and noted.

## Edge flags

Each ring edge is split wherever it starts or stops lying along an edge of
another wall it is joined to (a joint partner or a T partner, either way)
that is filled, collinear and overlapping within 1e-9 m (the shorter
edge's ends measured against the longer edge's line, so both walls get the
same answer), and each piece is
flagged with that wall or with none. Walls that touch without a connection
are drawn as if free, so they never share. A piece shared with nothing is
stroked: faces, free ends, gap jambs, the exposed part of a step or nib, a
T's other face either side of the joining wall, and a mitre against a wall
that is hidden or open.

## Tolerances

1e-9 m for intersections, coincidence and collinearity; 1e-9 rad for
parallel lines and same-direction walls; 3° and 6° for the collinear bands;
3° for a parallel T.

The tolerances are absolute, so the work is done in plan-local
coordinates: the walls are shifted by an origin near their centre, a
multiple of 1024 m so the shift is exact and a plan near the true origin
is not moved, and every output point is shifted back. A plan placed at
1e6 m (a national grid) gets the same flags as at the origin, and points
within the rounding of its own coordinates.

## Notes

Every degenerate case produces a note with a stable code (`NoteCode`) and is
dropped or squared; nothing of the declared input types throws. Output is
deterministic: the same input gives the same numbers in the same order.

## Fixtures

Every expected coordinate in `test/suites` was worked by hand, or by a
separate throwaway calculation from the definition, never copied from the
package's output. `test/lib/check.ts` re-derives each wall's region as a
membership test straight from the definition (it takes the joints from the
test, not from the package) and compares the polygons with it at sample
points; checks simplicity, that no edge crosses a divider, that the
reference line away from the ends (further than the largest divider reach
plus the thickness) is covered, and that face ends lie on their faces. Its
self-test feeds it wrong geometry (a hole at a hub, overlapping square ends,
a wall that lost its body, a bow-tie, a wall dropped at a corner-only
joint, a face end slid along its face, flipped edge flags) and must see it
fail. It also places each face end from the definition, and checks each
edge piece's flag against the polygons alone. The random networks run it on
1,000 seeded networks, some with joined ends a few millimetres apart, Ts,
gaps and walls without a fill; a network that fails is kept as a
named fixture with a hand-worked answer, and the generator is not narrowed.

## Performance

`test/suites/performance.ts` bounds the time for plans at the size the
renderer's reader admits on one level: 20,000 walls in doubled pairs, a fan
of 4,000 walls in one direction at one joint, and an ordinary grid of
20,200 walls. Each bound is several times what the linear code takes and
far below what a quadratic step would; a step that rescans the plan per
change fails it.
