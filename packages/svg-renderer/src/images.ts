// Image sources (spec sections 3.5 and 10). The renderer fetches nothing: an
// image is drawn only from bytes the caller supplies, keyed by its `src`, or
// from a `data:` URL in the file. Either way the bytes must sniff as PNG,
// JPEG or WebP by their signature, or as SVG by their text, within a size
// limit. The media type written comes from the sniff alone, never from a
// `data:` URL's label or a file name, and the picture is carried as a
// base64 `data:` URL in an <image>, so an SVG picture's markup never becomes
// part of the drawing and its scripts and links never run.

import { hashHex } from './hash.ts'
import { MAX_DRAWING_IMAGE_BYTES, MAX_IMAGE_BYTES } from './read/limits.ts'

/** Images the caller supplies, keyed by `src` exactly as the file writes it. */
export type Assets = ReadonlyMap<string, Uint8Array> | Readonly<Record<string, Uint8Array>>

export type ImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml'

/** An image's bytes, sniffed and within the size limit, or why it cannot be drawn. */
export type ImageSource =
  | { ok: true, type: ImageType, bytes: Uint8Array }
  | { ok: false, reason: string }

/** The bytes the caller supplied for a `src`, if any. */
export function suppliedAsset (assets: Assets | undefined, src: string): Uint8Array | undefined {
  if (!assets) return undefined
  if (assets instanceof Map) return assets.get(src)
  const record = assets as Readonly<Record<string, Uint8Array>>
  return Object.prototype.hasOwnProperty.call(record, src) ? record[src] : undefined
}

// ---- data: URLs ----

/** A parsed `data:` URL: its label as written and its bytes. */
export interface DataUrl {
  mediaType: string
  bytes: Uint8Array
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_VALUE = new Int8Array(128).fill(-1)
for (let i = 0; i < B64.length; i++) B64_VALUE[B64.charCodeAt(i)] = i
const isAsciiSpace = (c: number): boolean => c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d || c === 0x20

/**
 * Parses a `data:` URL by the WHATWG "data: URL processor": the label is
 * everything before the first comma; a label ending `;base64` (any case,
 * spaces allowed round it) marks the body as base64; the body is
 * percent-decoded first, either way, and a "#" ends it. Returns a string saying why when it
 * cannot be read, or when its bytes would pass `limit`.
 */
export function parseDataUrl (url: string, limit = MAX_IMAGE_BYTES): DataUrl | string {
  const s = url.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
  if (!/^data:/i.test(s)) return 'not a data: URL'
  const comma = s.indexOf(',', 5)
  if (comma < 0) return 'a data: URL with no comma'
  let label = s.slice(5, comma).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
  const b64 = /;[\t\n\f\r ]*base64[\t\n\f\r ]*$/i.exec(label)
  if (b64) label = label.slice(0, b64.index)
  // As a URL, a "#" starts the fragment, which is not part of the data.
  const hash = s.indexOf('#', comma + 1)
  const body = s.slice(comma + 1, hash < 0 ? undefined : hash)
  const raw = percentDecode(body)
  if (!b64 && raw.length > limit) return `its data is over the ${limit / 1024 / 1024} MB limit`
  let bytes = raw
  if (b64) {
    const decoded = forgivingBase64(raw)
    if (decoded === undefined) return 'its base64 data is not valid'
    if (decoded.length > limit) return `its data is over the ${limit / 1024 / 1024} MB limit`
    bytes = decoded
  }
  return { mediaType: label, bytes }
}

/** Percent-decodes a string's UTF-8 bytes: "%xx" with two hex digits becomes that byte; anything else is kept. */
function percentDecode (s: string): Uint8Array {
  const input = new TextEncoder().encode(s)
  const out = new Uint8Array(input.length)
  let n = 0
  const hex = (c: number): number => c >= 0x30 && c <= 0x39 ? c - 0x30 : (c | 0x20) >= 0x61 && (c | 0x20) <= 0x66 ? (c | 0x20) - 0x57 : -1
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (c === 0x25 && i + 2 < input.length) {
      const h = hex(input[i + 1])
      const l = hex(input[i + 2])
      if (h >= 0 && l >= 0) { out[n++] = h * 16 + l; i += 2; continue }
    }
    out[n++] = c
  }
  return out.subarray(0, n)
}

/** WHATWG's forgiving base64 decode: ASCII whitespace ignored, padding optional; undefined if invalid. */
function forgivingBase64 (input: Uint8Array): Uint8Array | undefined {
  const chars = new Uint8Array(input.length)
  let len = 0
  for (const c of input) if (!isAsciiSpace(c)) chars[len++] = c
  if (len % 4 === 0 && len > 0 && chars[len - 1] === 0x3d) { len--; if (chars[len - 1] === 0x3d) len-- }
  if (len % 4 === 1) return undefined
  const out = new Uint8Array(Math.floor(len * 3 / 4))
  let acc = 0
  let bits = 0
  let n = 0
  for (let i = 0; i < len; i++) {
    const v = chars[i] < 128 ? B64_VALUE[chars[i]] : -1
    if (v < 0) return undefined
    acc = ((acc << 6) | v) & 0xffffff
    bits += 6
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff }
  }
  return out.subarray(0, n)
}

/** Base64 of bytes, padded. */
export function base64 (bytes: Uint8Array): string {
  let s = ''
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    s += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63]
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const v = bytes[i] << 16
    s += `${B64[v >> 18]}${B64[(v >> 12) & 63]}==`
  } else if (rest === 2) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8)
    s += `${B64[v >> 18]}${B64[(v >> 12) & 63]}${B64[(v >> 6) & 63]}=`
  }
  return s
}

// ---- sniffing ----

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v)

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff]
const RIFF = [0x52, 0x49, 0x46, 0x46]
const WEBP = [0x57, 0x45, 0x42, 0x50]

/**
 * What an image's bytes are, by their content alone: PNG, JPEG and WebP by
 * signature; SVG when the bytes are UTF-8 text whose first element, after
 * an optional XML declaration and any comments, is an `svg` element. A
 * processing instruction (such as `xml-stylesheet`) or a DOCTYPE before it
 * makes the bytes none: either can name something a desktop editor would
 * fetch when it opens the picture. Anything else is undefined.
 */
export function sniffImage (bytes: Uint8Array): ImageType | undefined {
  if (startsWith(bytes, PNG)) return 'image/png'
  if (startsWith(bytes, JPEG)) return 'image/jpeg'
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'image/webp'
  return looksLikeSvg(bytes) ? 'image/svg+xml' : undefined
}

function looksLikeSvg (bytes: Uint8Array): boolean {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return false
  }
  let i = 0
  // The XML declaration may only come first, and is not a processing instruction.
  if (/^<\?xml[\t\n\r ]/.test(text.slice(i, i + 6))) {
    const end = text.indexOf('?>', i)
    if (end < 0) return false
    i = end + 2
  }
  for (;;) {
    while (i < text.length && /[\t\n\r ]/.test(text[i])) i++
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4)
      if (end < 0) return false
      i = end + 3
    } else {
      return /^<svg[\t\n\r />]/.test(text.slice(i, i + 5))
    }
  }
}

/**
 * The bytes to draw for an element's `src`: the caller's bytes for it if
 * supplied, else a `data:` URL's own bytes; then sniffed and size-checked.
 */
export function imageSource (src: string, assets: Assets | undefined): ImageSource {
  let bytes = suppliedAsset(assets, src)
  let label: string | undefined
  if (bytes !== undefined) {
    if (!(bytes instanceof Uint8Array)) return { ok: false, reason: 'the bytes supplied for it are not a Uint8Array' }
    if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: `the image supplied for it is over the ${MAX_IMAGE_BYTES / 1024 / 1024} MB limit` }
  } else if (/^[\t\n\f\r ]*data:/i.test(src)) {
    const parsed = parseDataUrl(src)
    if (typeof parsed === 'string') return { ok: false, reason: `its data: URL is not used: ${parsed}` }
    bytes = parsed.bytes
    label = parsed.mediaType
  } else {
    const shown = src.length > 200 ? `${src.slice(0, 200)}…` : src
    return { ok: false, reason: `"${shown}" was not supplied (the renderer fetches nothing)` }
  }
  const type = sniffImage(bytes)
  if (!type) {
    const said = label ? `; it is labelled "${label.slice(0, 64)}"` : ''
    return { ok: false, reason: `its bytes are not a PNG, JPEG, WebP or SVG image${said}` }
  }
  return { ok: true, type, bytes }
}

/** A picture written once into the drawing's definitions, by id; or why an image has none. */
export type Picture = { ok: true, id: string } | { ok: false, reason: string }

/**
 * The pictures one drawing inlines. Each distinct picture (by `src`, by the
 * supplied byte array, and by its encoded bytes) is base64-encoded and
 * written once, however many images show it, and the distinct pictures
 * together are held to a byte budget: past it, an image has no picture and
 * is drawn as a frame. So the SVG grows with the distinct pictures, never
 * with how often the file names them. A picture's id is the prefix and a
 * hash of its encoded bytes, so two drawings on one page that share an id
 * share the picture too.
 */
export class Pictures {
  /** The definitions to write, in the order first used. */
  readonly defs: Array<{ id: string, href: string }> = []
  private readonly bySrc = new Map<string, Picture>()
  private readonly byBytes = new Map<Uint8Array, Picture>()
  private readonly byHref = new Map<string, string>()
  private readonly ids = new Set<string>()
  /** The sizes of the pictures defined, so a copy of one is encoded to be recognised even when the budget is spent. */
  private readonly lengths = new Set<number>()
  private total = 0
  private readonly idPrefix: string
  private readonly assets: Assets | undefined
  private readonly budget: number

  constructor (idPrefix: string, assets: Assets | undefined, budget = MAX_DRAWING_IMAGE_BYTES) {
    this.idPrefix = idPrefix
    this.assets = assets
    this.budget = budget
  }

  /** The picture for an image's `src`. */
  forSrc (src: string): Picture {
    const known = this.bySrc.get(src)
    if (known) return known
    const picture = this.make(src)
    this.bySrc.set(src, picture)
    return picture
  }

  private make (src: string): Picture {
    const source = imageSource(src, this.assets)
    if (!source.ok) return source
    const same = this.byBytes.get(source.bytes)
    if (same) return same
    const length = source.bytes.length
    const fits = this.total + length <= this.budget
    let picture: Picture = { ok: false, reason: `the images in one drawing are limited to ${this.budget / 1024 / 1024} MB together, and this one would pass that` }
    if (fits || this.lengths.has(length)) {
      const href = `data:${source.type};base64,${base64(source.bytes)}`
      const id = this.byHref.get(href)
      if (id !== undefined) {
        picture = { ok: true, id }
      } else if (fits) {
        picture = { ok: true, id: this.define(href, length) }
      }
    }
    this.byBytes.set(source.bytes, picture)
    return picture
  }

  private define (href: string, length: number): string {
    this.total += length
    this.lengths.add(length)
    const base = `${this.idPrefix}-image-${hashHex(href)}`
    let id = base
    // Two different pictures with one hash: vanishingly rare, but kept apart.
    for (let n = 2; this.ids.has(id); n++) id = `${base}-${n}`
    this.ids.add(id)
    this.byHref.set(href, id)
    this.defs.push({ id, href })
    return id
  }
}
