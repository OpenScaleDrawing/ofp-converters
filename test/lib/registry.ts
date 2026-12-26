// The check registry (test/scope.json), and the LLM-written inputs with the image each was
// written from (test/required-inputs.json). See DESIGN-NOTES.md, "The check registry".

import fs from 'node:fs'
import path from 'node:path'

export interface Entry {
  min?: number
  suite?: 'slow'
}

export type Registry = Record<string, Entry>

export interface RequiredInput {
  path: string
  source: string
  imageSha256: string
}

export type RequiredInputs = Record<string, RequiredInput>

function readJsonFile (root: string, rel: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))
}

export function loadRegistry (root: string): Registry {
  return readJsonFile(root, 'test/scope.json') as Registry
}

export function loadRequiredInputs (root: string): RequiredInputs {
  return readJsonFile(root, 'test/required-inputs.json') as RequiredInputs
}

// Structural validity of one entry. Unknown keys are refused so a typo such as
// "mim" cannot pass as an entry with no `min`.
const ENTRY_KEYS = new Set(['min', 'suite'])

export function entryProblems (id: string, e: Entry): string[] {
  const out: string[] = []
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.has(k)) out.push(`${id}: unknown key "${k}"`)
  if (e.min !== undefined && (!Number.isInteger(e.min) || e.min < 0)) out.push(`${id}: min must be a non-negative integer`)
  if (e.suite !== undefined && e.suite !== 'slow') out.push(`${id}: suite must be "slow" when present`)
  if (!/^[a-z0-9][a-z0-9.-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+$/.test(id)) out.push(`${id}: not a well-formed check id`)
  return out
}
