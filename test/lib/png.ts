// A minimal PNG reader for the samples' exports: 8-bit RGB or RGBA, not
// interlaced. Enough to find where SimpleDraw drew dark pixels; anything else is
// refused with an error naming what it is. So is a file cut short: a chunk that
// runs past the end, no IEND, or image data that does not fill every row, which
// would otherwise read as black.

import zlib from 'node:zlib'

export interface Png {
  width: number
  height: number
  // Grey level 0 (black) to 255 (white) of each pixel, row by row, alpha
  // composited over white.
  grey: Uint8Array
  // Its red, green and blue, likewise.
  rgb: Uint8Array
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function readPng (bytes: Buffer): Png {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  let at = 8
  let width = 0
  let height = 0
  let channels = 0
  const data: Buffer[] = []
  let ended = false
  while (at + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(at)
    const type = bytes.toString('latin1', at + 4, at + 8)
    if (at + 12 + length > bytes.length) throw new Error(`a PNG cut short in its ${type} chunk`)
    const body = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const depth = body[8]
      const colour = body[9]
      const interlace = body[12]
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) throw new Error(`a PNG of depth ${depth}, colour type ${colour}, interlace ${interlace}, which this reader does not read`)
      channels = colour === 6 ? 4 : 3
    } else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') { ended = true; break }
    at += 12 + length
  }
  if (channels === 0) throw new Error('a PNG with no header')
  if (!ended) throw new Error('a PNG cut short: it has no IEND chunk')
  const raw = zlib.inflateSync(Buffer.concat(data))
  const stride = width * channels
  if (raw.length !== height * (stride + 1)) throw new Error(`a PNG whose image data is ${raw.length} bytes, not the ${height * (stride + 1)} its header gives`)
  const out = new Uint8Array(width * height)
  const rgb = new Uint8Array(width * height * 3)
  let prev = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0
      const b = prev[i]
      const c = i >= channels ? prev[i - channels] : 0
      let p = 0
      if (filter === 1) p = a
      else if (filter === 2) p = b
      else if (filter === 3) p = (a + b) >> 1
      else if (filter === 4) {
        const q = a + b - c
        const pa = Math.abs(q - a)
        const pb = Math.abs(q - b)
        const pc = Math.abs(q - c)
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error(`PNG filter ${filter}`)
      line[i] = (line[i] + p) & 0xff
    }
    for (let x = 0; x < width; x++) {
      const o = x * channels
      const alpha = channels === 4 ? line[o + 3] / 255 : 1
      const g = (line[o] + line[o + 1] + line[o + 2]) / 3
      out[y * width + x] = Math.round(g * alpha + 255 * (1 - alpha))
      for (let k = 0; k < 3; k++) rgb[(y * width + x) * 3 + k] = Math.round(line[o + k] * alpha + 255 * (1 - alpha))
    }
    prev = line
  }
  return { width, height, grey: out, rgb }
}

// The bounding box of the pixels darker than `threshold` inside a region, as
// pixel edges: [left, top, right, bottom], right and bottom exclusive.
export function darkBox (png: Png, region: [number, number, number, number], threshold = 128): [number, number, number, number] | undefined {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
  for (let y = Math.max(0, region[1]); y < Math.min(png.height, region[3]); y++) {
    for (let x = Math.max(0, region[0]); x < Math.min(png.width, region[2]); x++) {
      if (png.grey[y * png.width + x] >= threshold) continue
      if (x < l) l = x
      if (x + 1 > r) r = x + 1
      if (y < t) t = y
      if (y + 1 > b) b = y + 1
    }
  }
  return l === Infinity ? undefined : [l, t, r, b]
}
