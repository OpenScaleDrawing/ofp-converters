// The one guard every input passes. A value that cannot be used is replaced
// by its default or limit and noted; a required value that cannot be used
// makes the drawing empty. Nothing here throws.

import type { Note, NoteCode } from './types.ts'

/** Lengths beyond this are clamped to it. */
export const MAX_LENGTH = 1e6
/** Counts beyond this are capped to it (SimpleDraw's own cap). */
export const MAX_COUNT = 1000
/** Primitives per drawing. */
export const MAX_PRIMITIVES = 20_000

/** The notes of one drawing. `count-capped` is kept to one note, naming
 *  each cause once with how many times it happened, so its length does not
 *  grow with the input. */
export class Report {
  readonly notes: Note[] = []
  private readonly capCauses = new Map<string, { count: number, first: string | undefined }>()

  note (code: NoteCode, message: string): void {
    this.notes.push({ code, message })
  }

  /** A cause of the `count-capped` note; `where` names the first place it
   *  happened. */
  capped (cause: string, where?: string): void {
    const seen = this.capCauses.get(cause)
    if (seen === undefined) this.capCauses.set(cause, { count: 1, first: where })
    else seen.count++
  }

  /** Forgets the causes noted so far: what they capped is not drawn. */
  dropCaps (): void {
    this.capCauses.clear()
  }

  /** The notes, with the one `count-capped` note last. */
  finish (): Note[] {
    const out = [...this.notes]
    if (this.capCauses.size > 0) {
      const causes = [...this.capCauses].map(([cause, { count, first }]) => {
        if (count === 1) return first === undefined ? cause : `${cause} (${first})`
        return `${cause} (${count} times${first === undefined ? '' : `, first ${first}`})`
      })
      out.push({ code: 'count-capped', message: `Over the library's limit, so less was drawn: ${causes.join('; ')}.` })
    }
    return out
  }
}

/** Thrown inside a builder when a required value is unusable; the entry point
 *  turns it into an empty drawing carrying the notes so far. */
export class Unusable extends Error {}

export function isRecord (x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

const show = (x: unknown): string => {
  if (typeof x === 'number') return String(x)
  if (typeof x === 'string') return JSON.stringify(x.length > 40 ? x.slice(0, 40) + '…' : x)
  if (x === undefined) return 'missing'
  if (x === null) return 'null'
  return `a ${Array.isArray(x) ? 'list' : typeof x}`
}

/** A required container: an object, or the drawing is empty. */
export function requireRecord (r: Report, x: unknown, name: string): Record<string, unknown> {
  if (isRecord(x)) return x
  r.note('invalid-value', `${name} is ${show(x)}, not an object, so nothing is drawn.`)
  throw new Unusable(name)
}

export interface NumberRule {
  /** Smallest value allowed; with `positive`, it must also be above it. */
  min?: number
  positive?: boolean
  max?: number
  /** A length: clamped to [0, MAX_LENGTH] once usable. */
  length?: boolean
}

function inRange (x: number, rule: NumberRule): boolean {
  if (rule.positive === true && !(x > (rule.min ?? 0))) return false
  if (rule.min !== undefined && x < rule.min) return false
  if (rule.max !== undefined && x > rule.max) return false
  return true
}

function clampLength (r: Report, x: number, name: string): number {
  if (x > MAX_LENGTH) {
    r.note('invalid-value', `${name} is ${x} m, over the limit of ${MAX_LENGTH} m, so ${MAX_LENGTH} m is used.`)
    return MAX_LENGTH
  }
  return x
}

/** A required number: unusable (missing, not a finite number, out of range)
 *  makes the drawing empty. */
export function requireNumber (r: Report, x: unknown, name: string, rule: NumberRule = {}): number {
  if (typeof x !== 'number' || !Number.isFinite(x) || !inRange(x, rule)) {
    const why = typeof x === 'number' && Number.isFinite(x) ? 'out of range' : 'not a finite number'
    r.note('invalid-value', `${name} is ${show(x)}, ${why}, so nothing is drawn.`)
    throw new Unusable(name)
  }
  return rule.length === true ? clampLength(r, x, name) : x
}

/** An optional number: absent gives its default silently; unusable gives its
 *  default with a note. */
export function optionalNumber (r: Report, x: unknown, name: string, fallback: number, rule: NumberRule = {}): number {
  if (x === undefined) return fallback
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    r.note('invalid-value', `${name} is ${show(x)}, not a finite number, so the default ${fallback} is used.`)
    return fallback
  }
  if (rule.length === true && rule.positive !== true && rule.min === undefined && x < 0) {
    r.note('invalid-value', `${name} is ${x} m, below 0, so 0 is used.`)
    return 0
  }
  if (!inRange(x, rule)) {
    r.note('invalid-value', `${name} is ${x}, out of range, so the default ${fallback} is used.`)
    return fallback
  }
  return rule.length === true ? clampLength(r, x, name) : x
}

/** A number clamped to [lo, hi] with a note when that changed it; not finite:
 *  `fallback` with a note. Never reduced modulo anything. */
export function clampedNumber (r: Report, x: unknown, name: string, fallback: number, lo: number, hi: number): number {
  if (x === undefined) return fallback
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    r.note('invalid-value', `${name} is ${show(x)}, not a finite number, so the default ${fallback} is used.`)
    return fallback
  }
  if (x < lo || x > hi) {
    const c = Math.min(hi, Math.max(lo, x))
    r.note('invalid-value', `${name} is ${x}, outside ${lo} to ${hi}, so ${c} is used.`)
    return c
  }
  return x
}

/** A count: not finite or below 0.5 is unusable (required: the drawing is
 *  empty; optional: its default); otherwise rounded, with a note when that
 *  changed it, and capped at MAX_COUNT. `zeroAllowed` admits 0 itself. */
export function readCount (r: Report, x: unknown, name: string, opts: { fallback?: number, zeroAllowed?: boolean } = {}): number {
  const required = opts.fallback === undefined
  if (x === undefined && !required) return opts.fallback as number
  const usable = typeof x === 'number' && Number.isFinite(x) && (x >= 0.5 || (opts.zeroAllowed === true && x >= 0))
  if (!usable) {
    if (required) {
      r.note('invalid-value', `${name} is ${show(x)}, not a usable count, so nothing is drawn.`)
      throw new Unusable(name)
    }
    r.note('invalid-value', `${name} is ${show(x)}, not a usable count, so the default ${opts.fallback as number} is used.`)
    return opts.fallback as number
  }
  let n = Math.round(x)
  if (n !== x) r.note('invalid-value', `${name} is ${x}, not a whole number, so ${n} is used.`)
  if (n > MAX_COUNT) {
    r.capped(`${name} over ${MAX_COUNT} capped at ${MAX_COUNT}`, `${n} given`)
    n = MAX_COUNT
  }
  return n
}

/** A required enumeration (or boolean) of the generic layer. */
export function requireEnum<T> (r: Report, x: unknown, name: string, allowed: readonly T[]): T {
  if (allowed.includes(x as T)) return x as T
  r.note('invalid-value', `${name} is ${show(x)}, not one of ${allowed.map(a => String(a)).join(', ')}, so nothing is drawn.`)
  throw new Unusable(name)
}

/** An optional enumeration (or boolean): absent gives its default silently;
 *  an unknown value gives it with a note. */
export function optionalEnum<T> (r: Report, x: unknown, name: string, allowed: readonly T[], fallback: T): T {
  if (x === undefined) return fallback
  if (allowed.includes(x as T)) return x as T
  r.note('unknown-value', `${name} is ${show(x)}, not known, so the default ${String(fallback)} is used.`)
  return fallback
}

export interface Jambs { start: boolean, end: boolean }

/** Which jambs the renderer draws: both unless told otherwise. */
export function readJambs (r: Report, x: unknown, name: string): Jambs {
  if (x === undefined) return { start: true, end: true }
  if (!isRecord(x)) {
    r.note('invalid-value', `${name} is ${show(x)}, not an object, so both jambs are taken as drawn.`)
    return { start: true, end: true }
  }
  return {
    start: optionalEnum(r, x.start, `${name}.start`, [true, false], true),
    end: optionalEnum(r, x.end, `${name}.end`, [true, false], true)
  }
}
