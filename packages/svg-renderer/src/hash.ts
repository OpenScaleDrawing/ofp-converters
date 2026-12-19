// A short, stable hash for the ids the SVG needs: FNV-1a over UTF-16 code
// units, run with two offset bases and written as 16 hex digits. Not for
// security; only so that ids made from different content almost never match.

/** 16 hex digits hashing the given strings, in order. */
export function hashHex (...parts: readonly string[]): string {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (const s of parts) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i)
      a = Math.imul(a ^ c, 0x01000193) >>> 0
      b = Math.imul(b ^ c, 0x01000193) >>> 0
    }
    // A separator, so ["ab", "c"] and ["a", "bc"] differ.
    a = Math.imul(a ^ 0xffff, 0x01000193) >>> 0
    b = Math.imul(b ^ 0xffff, 0x01000193) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}
