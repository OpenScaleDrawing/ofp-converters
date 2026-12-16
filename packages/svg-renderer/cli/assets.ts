import fs from 'node:fs'
import path from 'node:path'

/** The most one asset may be, in bytes. */
export const ASSET_LIMIT = 10 * 1024 * 1024

/** Why an image source may not be read from disk or from a package, or undefined if it may. */
export function refuseSource (src: string): string | undefined {
  if (src.includes('\0')) return 'the source has a NUL character'
  // A scheme, or a drive letter (which looks like one): only data: is allowed, and the renderer handles that itself.
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src)) {
    return /^[A-Za-z]:/.test(src) ? 'the source is an absolute or drive-relative path' : 'the source is a URL, which is not fetched'
  }
  if (src.startsWith('/') || src.startsWith('\\')) return 'the source is an absolute path'
  if (path.isAbsolute(src) || path.win32.isAbsolute(src)) return 'the source is an absolute path'
  if (src.split(/[\\/]/).includes('..')) return 'the source leaves its folder with ".."'
  return undefined
}

/** True for a `data:` source, which carries its own bytes and is read by the renderer. */
export function isDataUrl (src: string): boolean {
  return /^data:/i.test(src)
}

/**
 * Reads `src` from inside `root`: both paths go through realpath and the
 * result is compared with path.relative, so a link that points out of the
 * folder is refused. Returns bytes, or `{ refused }` with the reason.
 */
export function readConfined (root: string, src: string): Uint8Array | { refused: string } {
  const refused = refuseSource(src)
  if (refused !== undefined) return { refused }
  let rootReal: string
  let fileReal: string
  try {
    rootReal = fs.realpathSync(root)
  } catch {
    return { refused: 'the assets folder cannot be read' }
  }
  try {
    fileReal = fs.realpathSync(path.resolve(rootReal, src))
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
    if (stat.size > ASSET_LIMIT) return { refused: `the file is larger than ${ASSET_LIMIT} bytes` }
    const bytes = fs.readFileSync(fileReal)
    if (bytes.length > ASSET_LIMIT) return { refused: `the file is larger than ${ASSET_LIMIT} bytes` }
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)
  } catch {
    return { refused: 'the file cannot be read' }
  }
}
