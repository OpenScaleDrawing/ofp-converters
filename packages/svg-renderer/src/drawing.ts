// The drawing's structure: everything drawn goes into a band, on a level's
// plan or on the sheet, with its drawing-order key. It is written band by
// band, back to front, and within each band level by level (lowest first,
// each moved by its offset) and then the sheet, so the bands keep their order
// across plans and the sheet: a sheet element in `back` is under every plan's
// walls, one in `labels` over them.

import { BANDS, compareOrder, type Band, type OrderKey } from './order.ts'
import { el, formatNumber, type SvgNode } from './svg.ts'
import type { LevelInfo } from './model/model.ts'
import type { Vec2 } from './geometry.ts'

/** Where something is drawn: a level's plan, or the sheet. */
export type Target = LevelInfo | 'sheet'

interface Entry { key: OrderKey, node: SvgNode, seq: number, pass: number }

export class Drawing {
  private readonly bands = new Map<Band, Map<Target, Entry[]>>()
  private seq = 0

  /**
   * Adds a drawn node. Within a band and target, every node of pass 0 is
   * written before any of pass 1 (so walls' outlines go over every wall's
   * fill), each pass in drawing order. Nodes with equal keys keep the order
   * they were added in.
   */
  add (target: Target, key: OrderKey, node: SvgNode, pass = 0): void {
    let byTarget = this.bands.get(key.band)
    if (!byTarget) { byTarget = new Map(); this.bands.set(key.band, byTarget) }
    let list = byTarget.get(target)
    if (!list) { list = []; byTarget.set(target, list) }
    list.push({ key, node, seq: this.seq++, pass })
  }

  /**
   * The content of the flipped group: a group per band that has anything in
   * it, holding a group per level (moved by its offset) and one for the
   * sheet. Empty groups are left out.
   */
  nodes (levels: ReadonlyArray<{ level: LevelInfo, offset: Vec2 }>): SvgNode[] {
    const out: SvgNode[] = []
    for (const band of BANDS) {
      const byTarget = this.bands.get(band)
      if (!byTarget) continue
      const groups: SvgNode[] = []
      for (const { level, offset } of levels) {
        const entries = byTarget.get(level)
        if (!entries?.length) continue
        const moved = formatNumber(offset[0]) !== '0' || formatNumber(offset[1]) !== '0'
        groups.push(el('g', [
          ['data-ofp-level', level.id ?? ''],
          ['transform', moved ? `translate(${formatNumber(offset[0])},${formatNumber(offset[1])})` : undefined]
        ], sorted(entries)))
      }
      const sheet = byTarget.get('sheet')
      if (sheet?.length) groups.push(el('g', [['data-ofp-sheet', '']], sorted(sheet)))
      if (groups.length) out.push(el('g', [['data-ofp-band', band]], groups))
    }
    return out
  }
}

function sorted (entries: Entry[]): SvgNode[] {
  return [...entries].sort((a, b) => a.pass - b.pass || compareOrder(a.key, b.key) || a.seq - b.seq).map(e => e.node)
}
