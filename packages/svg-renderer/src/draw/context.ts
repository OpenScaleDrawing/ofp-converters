// What every drawing module shares: the model, the options, the drawing being
// built, the box of everything drawn on each plan and on the sheet (for the
// frame), and the report lines drawing adds.

import { addBox, addPoint, boxOf, emptyBox, type Box, type Vec2 } from '../geometry.ts'
import type { Model, ModelElement } from '../model/model.ts'
import type { Drawing, Target } from '../drawing.ts'
import type { Pictures } from '../images.ts'
import type { OrderKey } from '../order.ts'
import type { ReportEntry } from '../report.ts'
import { el, formatNumber, strokeAttrs, type Attrs, type Hairline, type SvgNode } from '../svg.ts'

type Obj = Record<string, unknown>

/** The colour of anything with no style of its own. */
export const INK = '#000000'
/** A solid wall's fill with no style. */
export const WALL_FILL = '#4d4d4d'
/** A separator's colour with no style: light, so it reads as an invisible boundary. */
export const SEPARATOR_STROKE = '#a6a6a6'
/** A fallback leaf's or rectangle's fill, so what is under it does not show through. */
export const PAPER = '#ffffff'
/** The page's colour, for symbol parts drawn to stand out from a dark wall: a page may set --ofp-background. */
export const BACKGROUND = 'var(--ofp-background, #ffffff)'

/**
 * The passes within a band and target (see Drawing.add): in the walls band,
 * every wall's fill, then the opening parts drawn over the fill beside their
 * gaps, then every wall's outline, so a light in-wall part never paints over
 * half of a face or jamb line.
 */
export const PASS = Object.freeze({ fill: 0, inWall: 1, outline: 2 })

export class DrawContext {
  readonly boxes = new Map<Target, Box>()
  readonly notDrawn: ReportEntry[] = []
  readonly repaired: ReportEntry[] = []
  readonly dropped: ReportEntry[] = []
  readonly images: ReportEntry[] = []
  readonly limits: ReportEntry[] = []
  readonly faults: ReportEntry[] = []
  private readonly reportedKeys = new Set<string>()

  readonly model: Model
  readonly drawing: Drawing
  readonly hairline: Hairline
  readonly itemSymbols: boolean
  readonly pictures: Pictures

  constructor (model: Model, drawing: Drawing, hairline: Hairline, itemSymbols: boolean, pictures: Pictures) {
    this.model = model
    this.drawing = drawing
    this.hairline = hairline
    this.itemSymbols = itemSymbols
    this.pictures = pictures
  }

  /** Adds a drawn node and grows its target's box by the points it covers. */
  add (target: Target, key: OrderKey, node: SvgNode, box: Box, pass = 0): void {
    this.drawing.add(target, key, node, pass)
    let b = this.boxes.get(target)
    if (!b) { b = emptyBox(); this.boxes.set(target, b) }
    addBox(b, box)
  }

  /** Adds a report line once, however many plans the element is drawn on. */
  report (list: ReportEntry[], entry: ReportEntry): void {
    const k = JSON.stringify([entry.row, entry.id ?? null, entry.at ?? null, entry.message])
    if (this.reportedKeys.has(k)) return
    this.reportedKeys.add(k)
    list.push(entry)
  }

  /** An element's style, or undefined with styling off or none given. */
  style (me: ModelElement): Obj | undefined {
    const s = me.el.style
    return this.model.styleOn && s !== null && typeof s === 'object' && !Array.isArray(s) ? s as Obj : undefined
  }

  /** Stroke attributes for an element's outline: its style's colour, width and dash, else the defaults given. */
  stroke (style: Obj | undefined, colour = INK, dash?: string): Attrs {
    const width = typeof style?.width === 'number' ? style.width : undefined
    const d = typeof style?.dash === 'string' ? style.dash : dash
    return [['stroke', typeof style?.stroke === 'string' ? style.stroke : colour], ...strokeAttrs(this.hairline, width, d)]
  }
}

/** The group every element's drawing goes in, tagged with its id. */
export function elementGroup (id: string, children: readonly SvgNode[], attrs: Attrs = []): SvgNode {
  return el('g', [['data-ofp-id', id], ...attrs], children)
}

const pt = (p: Vec2): string => `${formatNumber(p[0])} ${formatNumber(p[1])}`

/** Path data for rings, each closed. */
export function ringsPath (rings: ReadonlyArray<readonly Vec2[]>): string {
  return rings.filter(r => r.length >= 2).map(r => `M${r.map(pt).join('L')}Z`).join('')
}

/** Path data for open polylines. */
export function linesPath (lines: ReadonlyArray<readonly Vec2[]>): string {
  return lines.filter(l => l.length >= 2).map(l => `M${l.map(pt).join('L')}`).join('')
}

/** The box of rings or lines. */
export function boxOfAll (lists: ReadonlyArray<readonly Vec2[]>): Box {
  const b = emptyBox()
  for (const l of lists) for (const p of l) addPoint(b, p)
  return b
}

export { boxOf }
