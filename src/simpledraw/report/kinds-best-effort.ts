// The export report's kinds under best effort (`bestEffort`), as data, in the order
// the report lists them, after the kept kinds of kinds-export.ts. Best effort
// converts the kinds this version converts and keeps every other element whole for
// SimpleDraw, with what depends on it: each such element is counted once, under its
// first kind this version does not convert, in this order, or under "depends on an
// element kept whole". The points a held line or curve names belong to it and are
// not counted, nor is a legacy ellipse, which SimpleDraw stores but does not draw.
// Two kinds list what changes in what is converted, because a join or a measured
// end reached a wall kept whole. See DESIGN-NOTES.md, "Best-effort export".

import type { ExportKind } from './kinds-export.ts'

const held = (kind: string, one: string, many: string, what = many): ExportKind & { kind: string } =>
  ({ kind, key: `kept whole: ${kind}`, one: `${one} kept whole for SimpleDraw: this converter does not convert ${what} yet`, many: `${many} kept whole for SimpleDraw: this converter does not convert ${what} yet` })

// One per SimpleDraw kind this version does not convert, by kinds.ts's name for it.
export const BEST_EFFORT_HELD_KINDS: readonly (ExportKind & { kind: string })[] = [
  held('line', 'plain line', 'plain lines'),
  held('line-dimension', 'plain line showing its length', 'plain lines showing their length', 'the lengths plain lines show'),
  held('line-intervals', 'plain line showing intervals', 'plain lines showing intervals', 'the intervals plain lines show'),
  held('wall-intervals', 'wall showing intervals', 'walls showing intervals', 'the intervals walls show'),
  held('curve', 'curve', 'curves'),
  held('opening-on-line', 'door or window on a plain line', 'doors and windows on plain lines'),
  held('shape', 'shape', 'shapes'),
  held('compass', 'compass rose', 'compass roses'),
  held('scale-bar', 'scale bar', 'scale bars'),
  held('electrical', 'electrical or lighting symbol', 'electrical and lighting symbols'),
  held('image', 'image', 'images'),
  held('item-measurements', 'item showing its measurements', 'items showing their measurements', 'the measurements items show')
]

// Any kind kinds.ts does not know (`unknown:…`).
export const BEST_EFFORT_UNKNOWN: ExportKind = {
  key: 'kept whole: unknown',
  one: 'element of a kind this converter does not know, kept whole for SimpleDraw',
  many: 'elements of kinds this converter does not know, kept whole for SimpleDraw'
}

export const BEST_EFFORT_DEPENDENT: ExportKind = {
  key: 'depends on an element kept whole',
  one: 'element kept whole for SimpleDraw with an element it depends on',
  many: 'elements kept whole for SimpleDraw with elements they depend on'
}

export const BEST_EFFORT_JOIN: ExportKind = {
  key: 'join to a wall kept whole',
  one: 'wall whose join to a wall kept whole is not written, so its end is drawn differently',
  many: 'walls whose joins to walls kept whole are not written, so their ends are drawn differently'
}

export const BEST_EFFORT_JOIN_DIMENSION: ExportKind = {
  key: 'dimension at a join to a wall kept whole',
  one: 'dimension that measures to a join to a wall kept whole, and so shows a different length',
  many: 'dimensions that measure to joins to walls kept whole, and so show different lengths'
}

export const BEST_EFFORT_KINDS: readonly ExportKind[] = [...BEST_EFFORT_HELD_KINDS, BEST_EFFORT_UNKNOWN, BEST_EFFORT_DEPENDENT, BEST_EFFORT_JOIN, BEST_EFFORT_JOIN_DIMENSION]

export const BEST_EFFORT_KEYS: ReadonlySet<string> = new Set(BEST_EFFORT_KINDS.map(k => k.key))

// The kinds that list something converted that changed, rather than something kept
// whole.
export const BEST_EFFORT_CHANGED_KEYS: ReadonlySet<string> = new Set([BEST_EFFORT_JOIN.key, BEST_EFFORT_JOIN_DIMENSION.key])

// The kind a legacy ellipse is: kept whole, never counted.
export const UNCOUNTED_KINDS: ReadonlySet<string> = new Set(['legacy-ellipse'])
