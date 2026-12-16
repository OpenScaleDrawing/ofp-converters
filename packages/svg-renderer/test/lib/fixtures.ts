// Files for the drawing's worked examples, shared by the drawing tests and
// the review page, so every case a test asserts can also be looked at.

type Obj = Record<string, unknown>

/** A 4 × 3 room traced anticlockwise on its inner faces, walls 0.3 thick outside, joined at every corner. */
export function room (extra: (walls: Obj[]) => void = () => {}): Obj[] {
  const corners = [[0, 0], [4, 0], [4, 3], [0, 3]]
  const ids = ['w-south', 'w-east', 'w-north', 'w-west']
  const walls: Obj[] = ids.map((id, i) => ({
    id,
    start: corners[i],
    end: corners[(i + 1) % 4],
    leftWidth: 0,
    rightWidth: 0.3,
    connections: [{ at: 'end', to: ids[(i + 1) % 4], toEnd: 'start' }]
  }))
  extra(walls)
  return walls
}

/** A `status:existing` door in a `status:demolish` wall, a view hiding demolition, and a label attached to the wall. */
export const demolish: Obj = {
  openfloorplan: '0.0.1',
  views: [{ id: 'no-demolition', name: 'Proposed', rules: [{ tag: 'status:demolish', visible: false }] }],
  defaultView: 'no-demolition',
  walls: room(walls => { walls[0].tags = ['status:demolish'] }),
  openings: [{ id: 'door-1', wall: 'w-south', kind: 'door', position: 2, width: 0.9, operation: 'swing', tags: ['status:existing'] }],
  labels: [{ id: 'note', text: 'Take down', size: 0.15, attachment: { element: 'w-south', offset: [0, -1] } }]
}

/** The room with its east wall styled with a stroke only. */
export const blueWall: Obj = {
  openfloorplan: '0.0.1',
  walls: room(walls => { walls[1].style = { stroke: '#336699' } })
}

/** A label coloured with a name rather than `#rrggbb`. */
export const redLabel: Obj = {
  openfloorplan: '0.0.1',
  labels: [{ id: 'red', text: 'Red?', size: 0.2, position: [1, 1], style: { fill: 'red' } }]
}

/** The T-junction: B ends on A's reference line, 0.1 inside A's near face. */
export const tJunction: Obj = {
  openfloorplan: '0.0.1',
  walls: [
    { id: 'A', start: [0, 0], end: [4, 0], leftWidth: 0.1, rightWidth: 0.2 },
    { id: 'B', start: [2, 2], end: [2, 0], leftWidth: 0.05, rightWidth: 0.05, connections: [{ at: 'end', to: 'A' }] }
  ]
}

/** Three walls 2 m long from the origin at 0°, 120° and 240°, 0.2 thick, centred, joined at their starts. */
export const threeWay: Obj = {
  openfloorplan: '0.0.1',
  walls: [0, 120, 240].map((a, i) => ({
    id: `w${a}`,
    start: [0, 0],
    end: [2 * Math.sin(a * Math.PI / 180), 2 * Math.cos(a * Math.PI / 180)].map(v => Math.round(v * 1e12) / 1e12),
    leftWidth: 0.1,
    rightWidth: 0.1,
    connections: [{ at: 'start', to: `w${[0, 120, 240][(i + 1) % 3]}`, toEnd: 'start' }]
  }))
}

/** A separator crossing a free wall: it is cut where it runs over the wall. */
export const separatorAcrossWall: Obj = {
  openfloorplan: '0.0.1',
  walls: [{ id: 'w', start: [0, 1], end: [4, 1], leftWidth: 0.1, rightWidth: 0.1 }],
  separators: [{ id: 's', start: [2, 0], end: [2, 2] }]
}

/** Shapes of every kind: arcs (example 04's gate swing, a rotated elliptical arc, a negative sweep, a full turn), a rotated ellipse, a polygon with a hole, curves. */
export const shapes: Obj = {
  openfloorplan: '0.0.1',
  shapes: [
    { id: 'gate-swing', kind: 'ellipse', center: [6.5, -2.4], radiusX: 0.9, radiusY: 0.9, startAngle: 270, sweep: 90 },
    { id: 'tilted-arc', kind: 'ellipse', center: [0, 0], radiusX: 2, radiusY: 1, rotation: 90, startAngle: 0, sweep: 90 },
    { id: 'back-arc', kind: 'ellipse', center: [0, 0], radiusX: 1, radiusY: 1, startAngle: 90, sweep: -90 },
    { id: 'full-arc', kind: 'ellipse', center: [3, 3], radiusX: 1, radiusY: 0.5, startAngle: 0, sweep: 360 },
    { id: 'pond', kind: 'ellipse', center: [3, 0], radiusX: 1, radiusY: 0.5, rotation: 30, style: { fill: '#88bbee' } },
    { id: 'frame', kind: 'polygon', outer: [[0, 4], [3, 4], [3, 6], [0, 6]], holes: [[[1, 4.5], [2, 4.5], [2, 5.5], [1, 5.5]]], style: { fill: '#cccccc', stroke: '#333333' } },
    { id: 'path', kind: 'polyline', points: [[-2, -2], [-1, -1.5], [0, -2]], style: { dash: 'dashed' } },
    { id: 'wave', kind: 'curve', points: [{ at: [4, 4], out: [1, 1] }, { at: [6, 4], in: [-1, 1] }] },
    { id: 'blob', kind: 'curve', closed: true, style: { fill: '#ffeeaa' }, points: [{ at: [5, 6], out: [0.5, 0], in: [-0.5, 0] }, { at: [6, 7], in: [0, -0.5], out: [0, 0.5] }, { at: [5, 8], out: [-0.5, 0], in: [0.5, 0] }] }
  ]
}

/** Text in several scripts and shapes: right to left, mixed, Chinese, several lines, runs of spaces, CRLF. */
export const scripts: Obj = {
  openfloorplan: '0.0.1',
  labels: [
    { id: 'arabic', text: 'غرفة النوم', size: 0.2, position: [0, 0] },
    { id: 'hebrew', text: 'חדר שינה', size: 0.2, position: [0, 1] },
    { id: 'chinese', text: '卧室', size: 0.2, position: [0, 2] },
    { id: 'mixed', text: 'Kitchen\nمطبخ', size: 0.2, position: [3, 0] },
    { id: 'digits', text: '١٢ غرفة', size: 0.2, position: [3, 1] },
    { id: 'rlm', text: '‏A room', size: 0.2, position: [3, 2] },
    { id: 'spaces', text: 'a   b', size: 0.2, position: [6, 0] },
    { id: 'crlf', text: 'one\r\ntwo', size: 0.2, position: [6, 1], rotation: 30 }
  ]
}

/** Every fixture above, by name, for the review page. */
export const FIXTURES: Readonly<Record<string, Obj>> = {
  'demolished wall': demolish,
  'blue-stroke wall': blueWall,
  'red label': redLabel,
  'T-junction': tJunction,
  'three walls at 120°': threeWay,
  'separator across a wall': separatorAcrossWall,
  shapes,
  scripts
}
