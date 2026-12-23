// The export report's kinds under best effort (`bestEffort`), as data, in the order
// the report lists them, after the kept kinds of kinds-export.ts. Best effort
// converts the kinds the converter converts and keeps every other element whole for
// SimpleDraw, with what depends on it: each such element is counted once, under a
// kind kinds.ts does not know, or under "depends on an element kept whole". The points a
// held line or curve names belong to it and are not counted, nor is a legacy ellipse, which
// SimpleDraw stores but does not draw.
// Two kinds list what changes in what is converted, because a join or a measured
// end reached a wall kept whole. See DESIGN-NOTES.md, "Best-effort export".

import type { ExportKind } from './kinds-export.ts'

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

export const BEST_EFFORT_KINDS: readonly ExportKind[] = [BEST_EFFORT_UNKNOWN, BEST_EFFORT_DEPENDENT, BEST_EFFORT_JOIN, BEST_EFFORT_JOIN_DIMENSION]

export const BEST_EFFORT_KEYS: ReadonlySet<string> = new Set(BEST_EFFORT_KINDS.map(k => k.key))

// The kinds that list something converted that changed, rather than something kept
// whole.
export const BEST_EFFORT_CHANGED_KEYS: ReadonlySet<string> = new Set([BEST_EFFORT_JOIN.key, BEST_EFFORT_JOIN_DIMENSION.key])

// The kind a legacy ellipse is: kept whole, never counted.
export const UNCOUNTED_KINDS: ReadonlySet<string> = new Set(['legacy-ellipse'])
