// Texts with neither an attachment nor a `reference`, and OFP labels with a
// position. Forward, the text's centre is the label's position, its angle its
// rotation, its colour the label's fill, and its drawn em height its size.
// Backward, a text is rebuilt as the text tool writes one, its `fontSize` the
// shortest decimal whose drawn size is the label's size.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { mod360, roundAngle } from '../../util/round.ts'
import { ofpColour } from '../colour.ts'
import { MAX_ROTATION } from '../constants.ts'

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

// A label's core from a text as the app loads it.
export function forwardText (t: JsonObject): JsonObject {
  const text = textOf(t.content)
  const label: JsonObject = { id: t.id as string }
  if (typeof t.name === 'string') label.name = t.name
  const fill = ofpColour(t.color)
  if (fill !== undefined) label.style = { fill }
  label.text = text
  label.size = drawnSize(t.fontSize as number, longestLine(text))
  label.position = [t.x as number, t.y as number]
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

// The text a label with a position gives, with the id given.
export function rebuildText (label: JsonObject, id: string): JsonObject {
  const text = textOf(label.text)
  const [x, y] = label.position as [number, number]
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
  if (typeof label.name === 'string') out.name = label.name
  return out
}
