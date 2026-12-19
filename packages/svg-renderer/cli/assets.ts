import fs from 'node:fs'
import path from 'node:path'

/** The most one asset may be, in bytes. */
export const ASSET_LIMIT = 10 * 1024 * 1024

/** The reason given for an asset over ASSET_LIMIT. */
export const OVER_SIZE = `it is over the ${ASSET_LIMIT / 1024 / 1024} MB size limit`

/** Why a path may not be read, before or after percent-decoding, or undefined if it may. */
function refusePath (p: string): string | undefined {
  if (p.includes('\0')) return 'the source has a NUL character'
  // A scheme, or a drive letter (which looks like one): only data: is allowed, and the renderer handles that itself.
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(p)) {
    return /^[A-Za-z]:/.test(p) ? 'the source is an absolute or drive-relative path' : 'the source is a URL, which is not fetched'
  }
  if (p.startsWith('/') || p.startsWith('\\')) return 'the source is an absolute path'
  if (path.isAbsolute(p) || path.win32.isAbsolute(p)) return 'the source is an absolute path'
  return undefined
}

/** Percent-decodes `%xx` sequences as UTF-8; undefined if the result is not UTF-8. */
function percentDecode (s: string): string | undefined {
  if (!s.includes('%')) return s
  const bytes: number[] = []
  const utf8 = new TextEncoder()
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      const cp = s.codePointAt(i) as number
      if (cp > 0xffff) i++
      bytes.push(...utf8.encode(String.fromCodePoint(cp)))
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes))
  } catch {
    return undefined
  }
}

/**
 * The name an image `src` is looked up by, in a package or a folder: the
 * relative path resolved as a link in a web page is, so percent-decoded,
 * with `.` segments dropped and each `..` taking off the segment before it.
 * Refused if it is absolute or a URL, before or after decoding, or if a `..`
 * would leave the folder.
 */
export function assetName (src: string): { name: string } | { refused: string } {
  const raw = refusePath(src)
  if (raw !== undefined) return { refused: raw }
  const decoded = percentDecode(src)
  if (decoded === undefined) return { refused: 'the source\'s percent-encoding is not UTF-8' }
  const after = refusePath(decoded)
  if (after !== undefined) return { refused: after }
  const segments: string[] = []
  for (const segment of decoded.split(/[\\/]/)) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) return { refused: 'the source leaves its folder with ".."' }
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) return { refused: 'the source names no file' }
  return { name: segments.join('/') }
}

/** True for a `data:` source (after leading ASCII whitespace, as the renderer reads it), which carries its own bytes. */
export function isDataUrl (src: string): boolean {
  return /^[\t\n\f\r ]*data:/i.test(src)
}

/**
 * Reads the asset `name` (from assetName) from inside `root`: both paths go
 * through realpath and the result is compared with path.relative, so a link
 * that points out of the folder is refused. Returns bytes, or `{ refused }`
 * with the reason.
 */
export function readConfined (root: string, name: string): Uint8Array | { refused: string } {
  let rootReal: string
  let fileReal: string
  try {
    rootReal = fs.realpathSync(root)
  } catch {
    return { refused: 'the assets folder cannot be read' }
  }
  try {
    fileReal = fs.realpathSync(path.resolve(rootReal, name))
  } catch {
    return { refused: 'the file is not there' }
  }
  const relative = path.relative(rootReal, fileReal)
  if (relative === '' || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    return { refused: 'the file is outside the assets folder' }
  }
  try {
    const stat = fs.statSync(fileReal)
    if (!stat.isFile()) return { refused: 'the source is not a file' }
    if (stat.size > ASSET_LIMIT) return { refused: OVER_SIZE }
    const bytes = fs.readFileSync(fileReal)
    if (bytes.length > ASSET_LIMIT) return { refused: OVER_SIZE }
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)
  } catch {
    return { refused: 'the file cannot be read' }
  }
}
