// Turning the caller's input into a parsed document, and the walk that bounds
// its nesting before any recursive code sees it.

import { MAX_DEPTH, MAX_FILE_BYTES, MAX_WALK_NODES } from './limits.ts'

/** A file as text, as UTF-8 bytes, or already parsed. */
export type Input = string | Uint8Array | object

export type Parsed =
  | { ok: true, doc: Record<string, unknown>, givenParsed: boolean }
  | { ok: false, row: 'not-an-object' | 'limit', message: string }

/** The length of a string's UTF-8 encoding, in bytes. Lone surrogates count as the 3 bytes of U+FFFD. */
export function utf8Length (s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++ } else n += 3
  }
  return n
}

function isBytes (input: unknown): input is Uint8Array {
  // Not instanceof: bytes made in another realm (an iframe, a vm context) are still bytes.
  return ArrayBuffer.isView(input) && Object.prototype.toString.call(input) === '[object Uint8Array]'
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export function parseInput (input: Input): Parsed {
  let text: string
  if (isBytes(input)) {
    if (input.length > MAX_FILE_BYTES) return tooBig(input.length)
    // Invalid UTF-8 becomes U+FFFD rather than refusing the file: spec section
    // 20.2 rejects only data that is not an object or has no version.
    // ignoreBOM keeps a BOM in the text, so exactly one is stripped below
    // whether the file came as bytes or as a string.
    text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(input)
  } else if (typeof input === 'string') {
    if (input.length > MAX_FILE_BYTES) return tooBig(input.length)
    const bytes = utf8Length(input)
    if (bytes > MAX_FILE_BYTES) return tooBig(bytes)
    text = input
  } else {
    if (!isObject(input)) return { ok: false, row: 'not-an-object', message: 'the file is not a JSON object' }
    return { ok: true, doc: input, givenParsed: true }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch (e) {
    return { ok: false, row: 'not-an-object', message: `the file is not JSON: ${(e as Error).message}` }
  }
  if (!isObject(doc)) return { ok: false, row: 'not-an-object', message: 'the file is not a JSON object' }
  return { ok: true, doc, givenParsed: false }
}

function tooBig (size: number): Parsed {
  return { ok: false, row: 'limit', message: `the file is ${size} bytes, more than the ${MAX_FILE_BYTES} this renderer reads` }
}

export type WalkVerdict = 'ok' | 'too-deep' | 'cycle' | 'too-large'

/** Shared across one file's walks, so the total work is bounded. */
export interface WalkBudget { nodes: number }

class Exit {
  readonly value: object
  constructor (value: object) { this.value = value }
}

/**
 * Walks a value without recursion. `depth` is the depth of the value itself
 * (the file is depth 1). Cycles are looked for only in a parsed object given
 * by the caller; JSON text cannot make one.
 */
export function walkDepth (root: unknown, depth: number, budget: WalkBudget, detectCycles: boolean): WalkVerdict {
  const values: unknown[] = [root]
  const depths: number[] = [depth]
  const onPath = new Set<object>()
  while (values.length > 0) {
    const v = values.pop()
    const d = depths.pop() as number
    if (v instanceof Exit) { onPath.delete(v.value); continue }
    if (v === null || typeof v !== 'object') continue
    if (++budget.nodes > MAX_WALK_NODES) return 'too-large'
    if (d > MAX_DEPTH) return 'too-deep'
    if (detectCycles) {
      if (onPath.has(v)) return 'cycle'
      onPath.add(v)
      values.push(new Exit(v))
      depths.push(d)
    }
    const children: unknown[] = Array.isArray(v) ? v : Object.values(v)
    for (const c of children) {
      if (c !== null && typeof c === 'object') {
        values.push(c)
        depths.push(d + 1)
      }
    }
  }
  return 'ok'
}
