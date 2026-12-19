// The golden renders: OFP examples 01 to 04, in every view each declares (or
// as drawn by default when it declares none), with item symbols on and off.
// Read and written as UTF-8 with LF line ends; compared byte for byte.
//
// Example 04 is not yet complete: its compass rose and scale bar are not drawn
// in this version (they wait for the symbol library), so its goldens hold
// everything else and its report has a "not drawn" line for each.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { render } from '../../src/index.ts'
import { exampleText } from './examples.ts'

export const GOLDEN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'golden')

export const GOLDEN_EXAMPLES = ['01-single-room.json', '02-open-plan-flat.json', '03-two-level-house.json', '04-basic-shed-base.json']

export interface GoldenCase {
  /** The golden file's name in test/golden. */
  file: string
  example: string
  view: string | undefined
  itemSymbols: boolean
}

export function goldenCases (): GoldenCase[] {
  const out: GoldenCase[] = []
  for (const example of GOLDEN_EXAMPLES) {
    const doc = JSON.parse(exampleText(example)) as { views?: Array<{ id: string }> }
    const views: Array<string | undefined> = doc.views?.length ? doc.views.map(v => v.id) : [undefined]
    for (const view of views) {
      for (const itemSymbols of [true, false]) {
        const stem = example.replace(/\.json$/, '')
        out.push({ file: `${stem}.${view ?? 'default'}.symbols-${itemSymbols ? 'on' : 'off'}.svg`, example, view, itemSymbols })
      }
    }
  }
  return out
}

/** A case's render, as the golden holds it: the SVG and a final LF. */
export function renderGolden (c: GoldenCase): string {
  const svg = render(exampleText(c.example), { ...(c.view !== undefined ? { view: c.view } : {}), itemSymbols: c.itemSymbols }).svg
  if (svg === undefined) throw new Error(`${c.file}: no SVG`)
  return `${svg}\n`
}
