// Draws a SimpleDraw file's OFP output over SimpleDraw's own PNG export of it, so
// that a person can see where the two differ: wall joins, door swings, stairs and
// text. The OFP output is drawn by the svg-renderer package, which shares no code
// with the converter; items are drawn as its plain labelled rectangles. The PNG
// sits underneath at full strength and the OFP drawing over it at half.
//
//   node tools/preview.ts <sample.json> [<sample.json> …] --out <dir>   (npm run preview)
//
// Each input's PNG is the file beside it with the extension .png (an input's
// `.json` in any case). The input is read as the converter reads it, a leading
// byte order mark dropped. Writes
// `<dir>/<name>.preview.svg` for each, and prints the renderer's report lines for
// anything it repaired, dropped or did not draw, which a reader of the overlay
// must not mistake for a difference in the conversion.
//
// Exit codes: 0 every overlay written; 1 a conversion or render failed; 2 did not
// run (bad arguments, a missing PNG, an output folder that could not be written).

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { render, type Report } from '@open-scale-drawing/svg-renderer'
import { toOfp } from '../src/simpledraw/export.ts'
import { PNG_ORIGIN_AT, PNG_SCALE } from '../src/simpledraw/constants.ts'
import { decode } from '../src/cli/inputs.ts'

/** Where a PNG export of a canvas `canvasWidth` metres wide puts the drawing. */
export interface PngFrame {
  pixelsPerMetre: number
  // The pixel position of the drawing's origin.
  origin: readonly [number, number]
}

export function pngFrame (canvasWidth: number, imageWidth: number, imageHeight: number): PngFrame {
  return {
    pixelsPerMetre: imageWidth / canvasWidth * PNG_SCALE,
    origin: [imageWidth * PNG_ORIGIN_AT[0], imageHeight * PNG_ORIGIN_AT[1]]
  }
}

/** A drawing point (metres, y up) as a pixel position in the PNG (y down). */
export function toPixel (f: PngFrame, p: readonly [number, number]): [number, number] {
  return [f.origin[0] + p[0] * f.pixelsPerMetre, f.origin[1] - p[1] * f.pixelsPerMetre]
}

/** The width and height of a PNG, from its header. */
export function pngSize (bytes: Buffer): [number, number] {
  if (bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') throw new Error('not a PNG')
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/**
 * The overlay of one SimpleDraw file: its PNG, and its OFP output drawn by the
 * renderer in the PNG's frame. Returns the SVG and the renderer's report.
 */
export function overlay (sdText: string, png: Buffer, name: string): { svg: string, report: Report } {
  const sd = JSON.parse(sdText) as { width?: unknown }
  if (typeof sd.width !== 'number' || !(sd.width > 0)) throw new Error(`${name} has no canvas width`)
  const [w, h] = pngSize(png)
  const frame = pngFrame(sd.width, w, h)
  const ofp = toOfp(sdText).bytes
  const r = render(ofp, { itemSymbols: false })
  if (r.svg === undefined) throw new Error(`the renderer rejected ${name}'s OFP output: ${JSON.stringify(r.report)}`)
  // The renderer's SVG units are metres with y flipped, so drawing (x, y) is at
  // (x, -y): the PNG's pixel (0, 0) is drawing (-ox / s, oy / s).
  const s = frame.pixelsPerMetre
  const viewBox = `${-frame.origin[0] / s} ${-frame.origin[1] / s} ${w / s} ${h / s}`
  const root = /^<svg [^>]*>/.exec(r.svg)
  if (root === null) throw new Error('the renderer\'s SVG has no root element')
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" x="0" y="0" width="${w}" height="${h}" viewBox="${viewBox}" preserveAspectRatio="none" opacity="0.5">` + r.svg.slice(root[0].length)
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<title>${escapeAttr(name)}: SimpleDraw's PNG, with the OFP output drawn over it at half strength</title>`,
    `<image x="0" y="0" width="${w}" height="${h}" href="data:image/png;base64,${png.toString('base64')}"/>`,
    drawing,
    '</svg>'
  ].join('\n')
  return { svg, report: r.report }
}

function reportLines (report: Report): string[] {
  const out: string[] = []
  for (const [key, entries] of Object.entries(report)) {
    if (!Array.isArray(entries)) continue
    for (const e of entries) out.push(`  ${key}: ${typeof e === 'object' && e !== null && 'message' in e ? String((e as { message: unknown }).message) : JSON.stringify(e)}`)
  }
  return out
}

// One input: its name, the PNG beside it, and its text and the PNG's bytes. Throws
// when either cannot be read.
export function previewInput (input: string): { name: string, pngPath: string, text: string, png: Buffer } {
  const name = path.basename(input).replace(/\.json$/i, '')
  const pngPath = /\.json$/i.test(input) ? input.replace(/\.json$/i, '.png') : `${input}.png`
  return { name, pngPath, text: decode(fs.readFileSync(input)), png: fs.readFileSync(pngPath) }
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let inputs: string[]
  let outDir: string
  try {
    const { values, positionals } = parseArgs({ options: { out: { type: 'string' } }, allowPositionals: true })
    if (values.out === undefined || positionals.length === 0) throw new Error('missing')
    inputs = positionals
    outDir = path.resolve(values.out)
    fs.mkdirSync(outDir, { recursive: true })
  } catch {
    console.log('DID NOT RUN  usage: node tools/preview.ts <sample.json> [...] --out <dir>')
    process.exit(2)
  }
  let code: 0 | 1 | 2 = 0
  for (const input of inputs) {
    let name: string
    let png: Buffer
    let text: string
    try {
      ({ name, text, png } = previewInput(input))
    } catch {
      console.log(`DID NOT RUN  ${path.basename(input)}: cannot read ${input} or the PNG beside it`)
      code = 2
      continue
    }
    try {
      const { svg, report } = overlay(text, png, name)
      const out = path.join(outDir, `${name}.preview.svg`)
      fs.writeFileSync(out, svg)
      const lines = reportLines(report)
      console.log(`wrote ${out}${lines.length === 0 ? '' : `; the renderer reports:\n${lines.join('\n')}`}`)
    } catch (e) {
      console.log(`FAIL  ${name}: ${(e as Error).message}`)
      if (code === 0) code = 1
    }
  }
  process.exitCode = code
}
