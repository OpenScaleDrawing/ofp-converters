import type { NoteCode } from './types.ts'

/** Every note code, in the order the type lists them. */
export const NOTE_CODES: readonly NoteCode[] = Object.freeze([
  'swing-clamped',
  'unknown-operation',
  'unknown-kind',
  'unknown-value',
  'invalid-value',
  'exit-width-clamped',
  'segment-dropped',
  'count-capped',
  'labels-ignored',
  'not-drawn',
  'internal-error',
  'non-finite-output',
  'drawn-as-box',
  'unknown-type'
])
