// The preview's calibration: where SimpleDraw's PNG export puts the drawing. The
// frame was fitted by hand on sample 01's wall; here it must still place that
// wall's drawn ends, and predict sample 02's four outer corners, as the PNGs draw
// them, within PNG_CALIBRATION_TOLERANCE_PX. The corners come from the walls'
// joined polygons, computed by plan-geometry from the converter's OFP output.

import { computePlanGeometry, type Vec2 } from '@open-scale-drawing/plan-geometry'
import { check, DidNotRun, type Case, type CaseContext, type SuiteContext } from '../lib/case.ts'
import { exporting, samplePaths } from '../lib/convert.ts'
import { darkBox, readPng, type Png } from '../lib/png.ts'
import { PNG_CALIBRATION_TOLERANCE_PX } from '../../src/simpledraw/constants.ts'
import { overlay, pngFrame, toPixel } from '../../tools/preview.ts'

// The credit SimpleDraw prints in the bottom right corner is left out.
const DRAWING_REGION: [number, number, number, number] = [0, 0, 2000, 1800]

function sample (c: CaseContext, n: string): { text: string, png: Png, pngBytes: Buffer } {
  const rel = samplePaths(c.root).get(n)
  if (rel === undefined) throw new DidNotRun(`there is no sample ${n}`)
  const pngBytes = c.readFixture(rel.replace(/\.json$/, '.png'))
  let png: Png
  try {
    png = readPng(pngBytes)
  } catch (e) {
    throw new DidNotRun(`sample ${n}'s PNG: ${(e as Error).message}`)
  }
  return { text: c.readText(rel), png, pngBytes }
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= PNG_CALIBRATION_TOLERANCE_PX

function calibration (): Case {
  return {
    id: 'preview/calibration/sample-02',
    run (c: CaseContext) {
      // Sample 01: the wall from (-3, 0) to (3, 0), 0.3 m thick above its line.
      const one = sample(c, '01')
      const f1 = pngFrame((JSON.parse(one.text) as { width: number }).width, one.png.width, one.png.height)
      const b1 = darkBox(one.png, DRAWING_REGION)
      if (b1 === undefined) throw new DidNotRun('sample 01\'s PNG has nothing drawn')
      const [l1, y1] = toPixel(f1, [-3, 0])
      const [r1] = toPixel(f1, [3, 0])
      check(near(b1[0], l1) && near(b1[2], r1) && near(b1[3], y1), `sample 01: the wall is drawn at ${JSON.stringify(b1)}; the calibration puts its ends at x ${l1} and ${r1} and its line at y ${y1}`)

      // Sample 02: the four outer corners of the joined walls.
      const two = sample(c, '02')
      const ofp = JSON.parse(new TextDecoder().decode(exporting(two.text, 'sample 02').bytes)) as { walls: { id: string, start: Vec2, end: Vec2, leftWidth?: number, rightWidth?: number, connections?: [] }[] }
      const g = computePlanGeometry({ walls: ofp.walls.map(w => ({ id: w.id, start: w.start, end: w.end, leftWidth: w.leftWidth ?? 0, rightWidth: w.rightWidth ?? 0, connections: w.connections ?? [] })) })
      const points = g.walls.flatMap(w => w.rings.flatMap(r => r.points))
      check(points.length > 0, 'plan-geometry gave sample 02\'s walls no polygons')
      const f2 = pngFrame((JSON.parse(two.text) as { width: number }).width, two.png.width, two.png.height)
      const xs = points.map(p => p[0])
      const ys = points.map(p => p[1])
      const corners: [string, Vec2][] = [
        ['top left', [Math.min(...xs), Math.max(...ys)]], ['top right', [Math.max(...xs), Math.max(...ys)]],
        ['bottom right', [Math.max(...xs), Math.min(...ys)]], ['bottom left', [Math.min(...xs), Math.min(...ys)]]
      ]
      const b2 = darkBox(two.png, DRAWING_REGION)
      if (b2 === undefined) throw new DidNotRun('sample 02\'s PNG has nothing drawn')
      const drawn: Record<string, [number, number]> = {
        'top left': [b2[0], b2[1]], 'top right': [b2[2], b2[1]], 'bottom right': [b2[2], b2[3]], 'bottom left': [b2[0], b2[3]]
      }
      for (const [name, p] of corners) {
        const want = toPixel(f2, p)
        const got = drawn[name]
        check(near(got[0], want[0]) && near(got[1], want[1]), `sample 02's ${name} corner is drawn at ${JSON.stringify(got)}; the calibration puts it at ${JSON.stringify(want)}`)
      }

      // The overlay itself: the PNG, and the renderer's drawing over it in the PNG's frame.
      const { svg } = overlay(two.text, two.pngBytes, '02-rectangular-room')
      check(svg.includes('href="data:image/png;base64,') && svg.includes(`viewBox="-5 -5 10 10"`) && svg.includes('data-ofp-id='), 'the overlay of sample 02 lacks its PNG, its frame or the renderer\'s walls')
      c.count(corners.length)
    }
  }
}

export default function suite (_s: SuiteContext): Case[] {
  return [calibration()]
}
