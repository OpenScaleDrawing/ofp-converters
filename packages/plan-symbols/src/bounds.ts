import { addBox, addPoint, arcBox, cubicBox, emptyBox, isEmptyBox, v } from './geometry.ts'
import type { Bounds, Primitive, TextPrimitive } from './types.ts'

/** A character's estimated width in ems: SimpleDraw's proxy widths. */
export function charWidth (ch: string): number {
  if (ch === 'm' || ch === 'w') return 1.69
  if (ch === '.' || ch === "'" || ch === '"') return 0.43
  return 0.61
}

/** A text's estimated width in ems. */
export function textEms (text: string): number {
  let w = 0
  for (const ch of text) w += charWidth(ch)
  return w
}

/** A text's estimated box: its estimated width by one em, about `at` as its
 *  anchor says, turned by its rotation (OFP degrees clockwise) about `at`. */
export function textBox (t: TextPrimitive): Bounds {
  const w = textEms(t.text) * t.height
  const x0 = t.anchor === 'start' ? 0 : t.anchor === 'middle' ? -w / 2 : -w
  const corners = [v(x0, -t.height / 2), v(x0 + w, -t.height / 2), v(x0 + w, t.height / 2), v(x0, t.height / 2)]
  const a = t.rotation * Math.PI / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const b = emptyBox()
  for (const p of corners) addPoint(b, v(t.at.x + p.x * c + p.y * s, t.at.y - p.x * s + p.y * c))
  return b
}

/** One primitive's box: shapes by their geometry, stroke excluded, arcs and
 *  curves by their exact extent; text by its estimated box. */
export function primitiveBox (p: Primitive): Bounds {
  const b = emptyBox()
  switch (p.kind) {
    case 'line':
      addPoint(b, p.from)
      addPoint(b, p.to)
      break
    case 'polyline':
      for (const q of p.points) addPoint(b, q)
      break
    case 'arc':
      addBox(b, arcBox(p.center, p.radius, p.start, p.sweep))
      break
    case 'circle':
      addPoint(b, v(p.center.x - p.radius, p.center.y - p.radius))
      addPoint(b, v(p.center.x + p.radius, p.center.y + p.radius))
      break
    case 'path': {
      let cur = p.start
      addPoint(b, cur)
      for (const s of p.segments) {
        if (s.kind === 'line') {
          addPoint(b, s.to)
          cur = s.to
        } else if (s.kind === 'cubic') {
          addBox(b, cubicBox(cur, s.c1, s.c2, s.to))
          cur = s.to
        } else {
          const r = Math.hypot(cur.x - s.center.x, cur.y - s.center.y)
          const a0 = Math.atan2(cur.y - s.center.y, cur.x - s.center.x)
          addBox(b, arcBox(s.center, r, a0, s.sweep))
          cur = v(s.center.x + r * Math.cos(a0 + s.sweep), s.center.y + r * Math.sin(a0 + s.sweep))
        }
      }
      break
    }
    case 'text':
      addBox(b, textBox(p))
      break
  }
  return b
}

/** Box of everything in `primitives`, in their frame; null when nothing is
 *  drawn. An entry that is not an object is skipped. */
export function drawingBounds (primitives: readonly Primitive[]): Bounds | null {
  const b = emptyBox()
  for (const p of primitives) {
    if (typeof p !== 'object' || p === null) continue
    const pb = primitiveBox(p)
    if (!isEmptyBox(pb)) addBox(b, pb)
  }
  return isEmptyBox(b) ? null : b
}
