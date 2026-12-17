import { drawModel, type Drawn } from './draw/draw.ts'
import { addBox, boxOf, emptyBox, isEmpty, translateBox, type Box, type Vec2 } from './geometry.ts'
import { layoutLevels, type Layout } from './layout.ts'
import { Model } from './model/model.ts'
import { read } from './read/read.ts'
import type { Report } from './report.ts'
import { el, Writer, type Hairline, type SvgNode } from './svg.ts'
import type { Assets } from './images.ts'
import { hashHex } from './hash.ts'

export { version as planGeometryVersion } from '@open-scale-drawing/plan-geometry'
export type { Report, ReportEntry, Row } from './report.ts'
export type { Hairline } from './svg.ts'
export type { Assets } from './images.ts'
export { formatLength, displayUnit, type DisplayUnit } from './units.ts'

/** Options for render. Every option is optional. */
export interface RenderOptions {
  /** A view id, or null for every element; by default the file's default view, or every element if it has none. */
  view?: string | null
  /** Off draws every item as a labelled rectangle. Default on. */
  itemSymbols?: boolean
  /** Off ignores the file's style. Default on. */
  style?: boolean
  /** The level ids to show. Default all. */
  levels?: readonly string[]
  /** Frame the drawing to the view's bounds. Default off. */
  bounds?: boolean
  /**
   * Images the caller supplies, as bytes keyed by each image's `src` exactly
   * as the file writes it (a Map or a plain object). The renderer fetches
   * nothing: an image neither supplied nor carried in a `data:` URL is drawn
   * as an empty frame and reported.
   */
  assets?: Assets
  /** Prefix for the ids the SVG needs. Default a hash of the repaired file and of the options that change the drawing. */
  idPrefix?: string
  /** Lines with no width of their own: 1 px that does not scale ("non-scaling", the default), or a fixed 0.005 m ("fixed"). */
  hairline?: Hairline
}

export interface RenderResult {
  /** The drawing, absent when the file is rejected. */
  svg?: string
  report: Report
  /** The ids of the file's views, after repair. */
  views: string[]
  /** The ids of the file's levels, after repair, lowest first. */
  levels: string[]
}

/** The margin round everything drawn, in metres. */
export const FRAME_MARGIN = 0.5

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'

/**
 * Renders an OFP file, given as its text, its UTF-8 bytes or already parsed,
 * as an SVG string. A parsed object is never changed.
 */
export function render (input: string | Uint8Array | object, options: RenderOptions = {}): RenderResult {
  const result = read(input)
  if (!result.doc) return { report: result.report, views: [], levels: [] }
  const report = result.report
  const model = new Model(result, { view: options.view, style: options.style, levels: options.levels })
  report.repaired.push(...model.repaired)
  report.dropped.push(...model.dropped)

  const layout = layoutLevels(model)
  if (layout.automatic) {
    report.layout.push({ row: 'layout', message: 'the levels\' plans overlap where their offsets put them, so they were laid out in a row, lowest first, 1 m apart; sheet elements stay in drawing coordinates' })
  }
  const prefix = idPrefix(result.doc, options)
  const drawn = drawModel(model, layout, { hairline: options.hairline ?? 'non-scaling', itemSymbols: options.itemSymbols !== false, idPrefix: prefix, ...(options.assets ? { assets: options.assets } : {}) })
  report.repaired.push(...drawn.repaired)
  report.dropped.push(...drawn.dropped)
  report.notDrawn.push(...drawn.notDrawn)
  report.images.push(...drawn.images)
  report.limits.push(...drawn.limits)
  report.rendererFaults.push(...drawn.faults)

  let frame = frameOf(drawn, layout)
  let clip: SvgNode | undefined
  let clipId: string | undefined
  if (options.bounds === true) {
    const ring = viewBounds(model)
    if (layout.automatic) {
      report.layout.push({ row: 'layout', message: 'the view\'s bounds were not used to frame the drawing, because the levels were laid out automatically' })
    } else if (!ring) {
      report.layout.push({ row: 'layout', message: 'framing to bounds was asked for, but the view used has no bounds; the drawing is framed to everything drawn' })
    } else {
      clipId = `${prefix}-bounds`
      clip = el('clipPath', [['id', clipId]], [el('polygon', [['points', ring.flatMap(p => [p[0], p[1]])]])])
      frame = boxOf(ring)
    }
  }
  if (isEmpty(frame)) {
    report.layout.push({ row: 'layout', message: 'there is nothing to draw, so the drawing has a fixed frame round the origin' })
    frame = { minX: -FRAME_MARGIN, minY: -FRAME_MARGIN, maxX: FRAME_MARGIN, maxY: FRAME_MARGIN }
  } else if (!clip) {
    frame = { minX: frame.minX - FRAME_MARGIN, minY: frame.minY - FRAME_MARGIN, maxX: frame.maxX + FRAME_MARGIN, maxY: frame.maxY + FRAME_MARGIN }
  }

  const content = el('g', [['transform', 'scale(1,-1)'], ['clip-path', clipId ? `url(#${clipId})` : undefined]], drawn.drawing.nodes(layout.levels))
  // Each picture once: a unit square its images stretch to their own size.
  const pictures = drawn.pictures.map(p => el('symbol', [['id', p.id], ['viewBox', '0 0 1 1'], ['preserveAspectRatio', 'none']], [
    el('image', [['width', 1], ['height', 1], ['preserveAspectRatio', 'none'], ['xlink:href', p.href]])
  ]))
  const defs = [...(clip ? [clip] : []), ...pictures]
  const svg = el('svg', [
    ['xmlns', SVG_NS],
    ['xmlns:xlink', pictures.length > 0 ? XLINK_NS : undefined],
    ['viewBox', [frame.minX, -frame.maxY, frame.maxX - frame.minX, frame.maxY - frame.minY]]
  ], defs.length > 0 ? [el('defs', [], defs), content] : [content])

  const writer = new Writer()
  const text = writer.write(svg)
  if (writer.replaced > 0) {
    report.repaired.push({ row: 'xml-characters', message: `${writer.replaced} character(s) that XML cannot carry were written as U+FFFD` })
  }
  if (writer.nonFinite > 0) {
    report.rendererFaults.push({ row: 'renderer-bug', message: `${writer.nonFinite} number(s) were not finite and were written as 0` })
  }
  const ids = (list: unknown): string[] => Array.isArray(list) ? list.map(e => (e as { id: string }).id) : []
  return { svg: text, report, views: ids(result.doc.views), levels: ids(result.doc.levels) }
}

/** The view's `bounds` ring, if the view used has one. */
function viewBounds (model: Model): Vec2[] | undefined {
  if (model.view === null) return undefined
  const views = Array.isArray(model.doc.views) ? model.doc.views as Array<Record<string, unknown>> : []
  const ring = views.find(v => v.id === model.view)?.bounds
  return Array.isArray(ring) && ring.length >= 3 ? ring as Vec2[] : undefined
}

/**
 * Everything drawn, in drawing coordinates: each plan's drawing (text by its
 * estimated box included) moved by its offset, and the sheet's.
 */
function frameOf (drawn: Drawn, layout: Layout): Box {
  const frame = emptyBox()
  for (const { level, offset } of layout.levels) {
    const b = drawn.boxes.get(level)
    if (b) addBox(frame, translateBox(b, offset))
  }
  const sheet = drawn.boxes.get('sheet')
  if (sheet) addBox(frame, sheet)
  return frame
}

/**
 * The prefix for ids in the SVG: the caller's, made safe for an XML id, or a
 * hash of the repaired file and of the options that change what is drawn,
 * so two renders on one page do not collide, while the same file and
 * options give the same ids however the file was passed (text, bytes, with
 * a byte-order mark, or parsed). Pictures are not in it: their ids hash
 * their own bytes.
 */
function idPrefix (doc: object, options: RenderOptions): string {
  const given = options.idPrefix
  if (given !== undefined) {
    const safe = given.replace(/[^A-Za-z0-9_.-]/g, '_')
    return /^[A-Za-z_]/.test(safe) ? safe : `ofp-${safe}`
  }
  const drawn = {
    // No view given (the file's default) is kept apart from any view id, and from null (every element).
    view: options.view === undefined ? [] : options.view,
    levels: options.levels ?? null,
    bounds: options.bounds === true,
    itemSymbols: options.itemSymbols !== false,
    style: options.style !== false,
    hairline: options.hairline ?? 'non-scaling'
  }
  return `ofp-${hashHex(JSON.stringify(doc), JSON.stringify(drawn))}`
}

