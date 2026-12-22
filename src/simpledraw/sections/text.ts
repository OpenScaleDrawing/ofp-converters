// Texts and OFP labels. Forward, the text's centre is the label's position, its
// angle its rotation, its colour the label's fill, its content as shown (tokens
// filled in) the label's text, and its drawn em height its size; a text attached
// to an item is a label attached to it, its offset the attachment's, with the
// position it is drawn at as `derived.position`. Backward, a text is rebuilt as
// the text tool writes one, its `fontSize` the shortest decimal whose drawn size
// is the label's size, and a label attached to an item as the item panel's label
// is attached.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { mod360, roundAngle, roundLength } from '../../util/round.ts'
import { drawnColour, ofpColour } from '../colour.ts'
import { MAX_ROTATION } from '../constants.ts'
import { shownContent, type TokenContext } from './tokens.ts'

// The ratio of the font's em to the nominal size, from the font asset.
const EM_RATIO = 42 / 23.583984375

// The length of a text's longest line in UTF-16 code units, at least 1.
export function longestLine (text: string): number {
  return Math.max(1, ...text.split('\n').map(l => l.length))
}

// The em height SimpleDraw draws a text of this nominal size and longest line at.
// The one expression both directions use, so that a size read back gives the same
// floating-point value.
export function drawnSize (fontSize: number, longest: number): number {
  return fontSize * EM_RATIO * (1.6 * longest) / (1.6 * longest + 0.5)
}

// The nominal size that draws at `size`: the shortest decimal whose drawn size is
// exactly `size`, else the algebraic inverse itself.
export function fontSizeFor (size: number, longest: number): number {
  const f = size * (1.6 * longest + 0.5) / (EM_RATIO * 1.6 * longest)
  for (let p = 1; p <= 17; p++) {
    const c = Number(f.toPrecision(p))
    if (drawnSize(c, longest) === size) return c
  }
  return f
}

const textOf = (content: Json | undefined): string => (typeof content === 'string' ? content : '')

// ---- Forward --------------------------------------------------------------------

// The core attachment of a label: the item it moves with, and the offset of its
// centre from the item's.
export interface CoreAttachment { element: string, offset: [number, number] }

// The core attachment of a text as the app loads it, when it moves with `item`, an
// item converted with a core form: its `params` as the offset, less how far OFP's centre
// of the element lies from SimpleDraw's (`off`, nothing for all but some shapes).
// Undefined when the text is not
// attached, or its `params` are not two numbers, which the load does not place it by.
export function coreAttachment (t: JsonObject, item: JsonObject | undefined, off: readonly [number, number] = [0, 0]): CoreAttachment | undefined {
  const a = t.attachment
  if (item === undefined || !isJsonObject(a) || a.target !== item.id || a.kind !== 'centerOffset') return undefined
  const p = a.params
  if (!isJsonObject(p) || typeof p.x !== 'number' || typeof p.y !== 'number') return undefined
  return { element: item.id as string, offset: [moved(p.x, -off[0]), moved(p.y, -off[1])] }
}

// An offset moved by a difference of two centres, at OFP's precision; as it is, where
// there is none.
const moved = (x: number, by: number): number => (by === 0 ? x : roundLength(x + by))

// A label's core from a text as the app loads it, in its drawing (`ctx`), with its
// core attachment if it has one. An attached label has no position; the position
// it is drawn at goes in `derived.position`, for readers that do not attach.
export function forwardText (t: JsonObject, ctx: TokenContext, attach?: CoreAttachment): JsonObject {
  const text = shownContent(t, ctx)
  const label: JsonObject = { id: t.id as string }
  if (typeof t.name === 'string') label.name = t.name
  const fill = drawnColour(t.color)
  if (fill !== undefined) label.style = { fill }
  label.text = text
  label.size = drawnSize(t.fontSize as number, longestLine(text))
  if (attach === undefined) label.position = [t.x as number, t.y as number]
  else {
    const [dx, dy] = attach.offset
    label.attachment = dx === 0 && dy === 0 ? { element: attach.element } : { element: attach.element, offset: [dx, dy] }
    label.derived = { position: [t.x as number, t.y as number] }
  }
  const angle = typeof t.angle === 'number' && Number.isFinite(t.angle) ? t.angle : 0
  const rotation = mod360(roundAngle(mod360(-angle * 180 / Math.PI)))
  if (rotation !== 0) label.rotation = rotation
  return label
}

// ---- Backward ---------------------------------------------------------------------

// Whether a label's rotation is a number too large to reduce to one turn.
export const rotationTooLarge = (rotation: Json | undefined): boolean =>
  typeof rotation === 'number' && Number.isFinite(rotation) && Math.abs(rotation) > MAX_ROTATION

// A text's angle from a label's rotation: radians anticlockwise, in (-π, π]. The
// rotation is reduced to one turn in degrees first, which is exact; one too large
// to reduce is read as 0.
export function angleOf (rotation: Json | undefined): number {
  if (typeof rotation !== 'number' || !Number.isFinite(rotation) || rotationTooLarge(rotation)) return 0
  let a = -(rotation % 360) * Math.PI / 180
  if (a <= -Math.PI) a += 2 * Math.PI
  else if (a > Math.PI) a -= 2 * Math.PI
  return a === 0 ? 0 : a
}

// The item a label is attached to, as rebuilt: its SimpleDraw id, its centre, and how far
// OFP's centre of the element lies from that.
export interface RebuiltTarget { id: string, centre: [number, number], off?: readonly [number, number] }

// The offset of a label's attachment, [0, 0] when it has none.
export function offsetOf (label: JsonObject): [number, number] {
  const a = isJsonObject(label.attachment) ? label.attachment : {}
  const o = a.offset
  return Array.isArray(o) && o.length === 2 && typeof o[0] === 'number' && typeof o[1] === 'number' ? [o[0], o[1]] : [0, 0]
}

// The text a label gives, with the id given: at its position; or, attached to an
// item rebuilt as `target`, at the item's centre plus the offset, attached to it
// as the item panel attaches a label.
export function rebuildText (label: JsonObject, id: string, target?: RebuiltTarget): JsonObject {
  const text = textOf(label.text)
  let x: number
  let y: number
  let attachment: JsonObject | undefined
  if (target === undefined) [x, y] = label.position as [number, number]
  else {
    const [ox, oy] = offsetOf(label)
    const [dx, dy] = [moved(ox, target.off?.[0] ?? 0), moved(oy, target.off?.[1] ?? 0)]
    x = target.centre[0] + dx
    y = target.centre[1] + dy
    attachment = { target: target.id, kind: 'centerOffset', params: { x: dx, y: dy }, deps: [target.id] }
  }
  const fill = isJsonObject(label.style) ? ofpColour(label.style.fill) : undefined
  const out: JsonObject = {
    id,
    type: 'text',
    x,
    y,
    draft: false,
    content: text,
    fontSize: fontSizeFor(label.size as number, longestLine(text)),
    angle: angleOf(label.rotation),
    color: fill ?? '#000000'
  }
  if (attachment !== undefined) out.attachment = attachment
  if (typeof label.name === 'string') out.name = label.name
  return out
}
