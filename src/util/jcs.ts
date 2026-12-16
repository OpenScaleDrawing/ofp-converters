// RFC 8785, the JSON Canonicalization Scheme: object keys sorted by their UTF-16
// code units, no whitespace, and numbers and strings serialised exactly as
// ECMAScript's JSON.stringify does (the RFC adopts ECMAScript's number format).

import { isJsonObject, type Json } from './json.ts'

// A value that has no RFC 8785 form. JSON.parse can produce both kinds (a lone
// surrogate in a string; a number that overflows once scaled), so a caller
// reading another tool's file can meet it on any element.
export class CanonicalError extends Error {}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

// Whether a string is not well-formed Unicode, and so has no RFC 8785 form.
export const hasLoneSurrogate = (s: string): boolean => LONE_SURROGATE.test(s)

function str (s: string): string {
  // The RFC requires well-formed Unicode; JSON.stringify would escape a lone
  // surrogate rather than refuse it.
  if (hasLoneSurrogate(s)) throw new CanonicalError(`cannot canonicalise a string holding a lone surrogate: ${JSON.stringify(s)}`)
  return JSON.stringify(s)
}

export function canonicalJson (value: Json): string {
  if (value === null || typeof value === 'boolean') return String(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new CanonicalError(`cannot canonicalise ${value}: not a JSON number`)
    // JSON.stringify writes -0 as 0, as the RFC requires.
    return JSON.stringify(value)
  }
  if (typeof value === 'string') return str(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (isJsonObject(value)) {
    // The default sort compares UTF-16 code units, which is the RFC's order.
    const keys = Object.keys(value).sort()
    return '{' + keys.map(k => str(k) + ':' + canonicalJson(value[k])).join(',') + '}'
  }
  throw new CanonicalError(`cannot canonicalise a ${typeof value}`)
}
