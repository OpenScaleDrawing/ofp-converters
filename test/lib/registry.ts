// The check registry (test/scope.json), its baseline, and the rules that keep a
// check from leaving scope silently. Shared by the runner's registry suites and
// the gate. See DESIGN-NOTES.md, "The check registry".

import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

export interface Entry {
  from: number
  needs?: string[]
  min?: number
  minReason?: string
  deferred?: string
  suite?: 'slow'
  files?: string[]
}

export type Registry = Record<string, Entry>

export interface RequiredInput {
  path: string
  source: string
  imageSha256: string
}

export type RequiredInputs = Record<string, RequiredInput>

export interface Baseline {
  checks: Registry
  inputs: RequiredInputs
  phaseC: string[]
}

// The first and last steps of this build. The steps before it built the core, and
// main's baseline holds their checks. A check added after the baseline may not be
// later than the last.
export const FIRST_STEP = 16
export const LAST_STEP = 22
// The first step that would belong to a next build, whose checks would have to
// match a pattern in test/phase-c.json. No next build is planned, so the list is
// empty and no check may be that late.
export const PHASE_C_FROM = 23
export const MAX_STEP = 22

export const PATHS = {
  scope: 'test/scope.json',
  baseline: 'test/scope.baseline.json',
  phaseC: 'test/phase-c.json',
  buildStep: 'test/build-step.json',
  requiredInputs: 'test/required-inputs.json',
  kindSteps: 'test/kind-steps.json',
  reviewStatus: 'test/review-status.json',
  sittings: 'test/sittings.json',
  scopeChanges: 'test/scope-changes.json',
  expectedChanges: 'test/expected-changes.json'
} as const

export function readJsonFile (root: string, rel: string): unknown {
  const text = fs.readFileSync(path.join(root, rel), 'utf8')
  return JSON.parse(text)
}

export function loadRegistry (root: string): Registry {
  return readJsonFile(root, PATHS.scope) as Registry
}

export function loadBaseline (root: string): Baseline {
  return readJsonFile(root, PATHS.baseline) as Baseline
}

export function loadPhaseC (root: string): string[] {
  return readJsonFile(root, PATHS.phaseC) as string[]
}

export function loadRequiredInputs (root: string): RequiredInputs {
  return readJsonFile(root, PATHS.requiredInputs) as RequiredInputs
}

export function loadBuildStep (root: string): number {
  const v = readJsonFile(root, PATHS.buildStep) as { step?: unknown }
  if (typeof v.step !== 'number' || !Number.isInteger(v.step) || v.step < 1 || v.step > MAX_STEP) {
    throw new Error(`${PATHS.buildStep}: "step" must be an integer 1–${MAX_STEP}`)
  }
  return v.step
}

// A phase C pattern: `*` stands for one or more whole id tokens, `{a,b}` for
// alternatives within a token.
export function patternToRegExp (pattern: string): RegExp {
  const tokens = pattern.split('/').map(t => {
    if (t === '*') return '[^/]+(?:/[^/]+)*'
    let out = ''
    for (let i = 0; i < t.length; i++) {
      const ch = t[i]
      if (ch === '{') {
        const end = t.indexOf('}', i)
        if (end < 0) throw new Error(`unclosed { in pattern ${pattern}`)
        const alts = t.slice(i + 1, end).split(',').map(escapeRe)
        out += `(?:${alts.join('|')})`
        i = end
      } else if (ch === '*') {
        throw new Error(`* must be a whole token in pattern ${pattern}`)
      } else {
        out += escapeRe(ch)
      }
    }
    return out
  })
  return new RegExp(`^${tokens.join('/')}$`)
}

function escapeRe (s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function matchesAny (id: string, patterns: string[]): boolean {
  return patterns.some(p => patternToRegExp(p).test(id))
}

export interface Violation {
  rule: BaselineRule
  message: string
}

export type BaselineRule =
  | 'ids-kept'
  | 'from-deferred'
  | 'min-reason'
  | 'needs-not-added'
  | 'files-kept'
  | 'inputs-kept'
  | 'phase-c-boundary'
  | 'phase-c-unchanged'
  | 'added-from'

export const BASELINE_RULES: BaselineRule[] = [
  'ids-kept', 'from-deferred', 'min-reason', 'needs-not-added', 'files-kept',
  'inputs-kept', 'phase-c-boundary', 'phase-c-unchanged', 'added-from'
]

// A reason must stand on its own: it is read in this repo by people who cannot see
// where the decision was made, so it has to say what the reason is, in words. A
// reason that is only a reference (a path outside the repo, a task number, a
// review finding id such as "G4-1", "D-11" or "S1E-1") says nothing to them. This
// is a lint, not a proof; each reason is still read in review.
export const MIN_REASON_LENGTH = 20
const OUTSIDE_PATH_RE = /claude\/|[a-z0-9]+-workspace\b/i
const TASK_RE = /\btask[\s\-\u2013]?\d+/i
// Finding ids by the prefixes reviews use. Named prefixes only, so ordinary terms
// such as SHA-256, UTF-8 or ISO-8601 are not mistaken for one.
const FINDING_RE = /\b(?:GB|G|B|D|N|FR|S1[CE](?:[\-\u2013]R)?)\d*[\-\u2013]\d+\b|\b(?:N|FR)\u00a7\d/

export function reasonProblem (reason: unknown): string | undefined {
  if (typeof reason !== 'string' || reason.trim() === '') return 'is missing or empty'
  const meaningful = reason.match(/[\p{L}\p{N}]/gu)?.length ?? 0
  if (meaningful < MIN_REASON_LENGTH) return `has fewer than ${MIN_REASON_LENGTH} letters or digits; say what the reason is`
  if (OUTSIDE_PATH_RE.test(reason) || TASK_RE.test(reason) || FINDING_RE.test(reason)) {
    return 'cites a reference from outside this repo; it must be complete in itself'
  }
  return undefined
}

// Which baseline entries the rules bind: those this build owns.
export function isBound (baselineEntry: Entry): boolean {
  return baselineEntry.from <= LAST_STEP
}

// What a baseline written over main's gives up, and what else it changes. What main's
// held for an earlier build's steps is kept: no check gone, none moved later, no
// `min` lowered, no `files` path or external input dropped, no `needs` gained (a
// check with an absent need does not run). A reason does not excuse one here, as it
// does in the registry. The entries main's had for this build's own steps are this
// build's to change, so those, and the phase C list, are only named.
export function baselineLosses (mains: Baseline, now: Baseline): { losses: string[], changes: string[] } {
  const own = (id: string): boolean => Object.hasOwn(mains.checks, id) && mains.checks[id].from >= FIRST_STEP
  const lost = registryLosses(mains, now).filter(l => !own(l.entry))
  const losses = lost.map(l => l.text)
  const changes: string[] = []
  for (const [id, was] of Object.entries(mains.checks)) {
    const is = Object.hasOwn(now.checks, id) ? now.checks[id] : undefined
    if (is === undefined ? !own(id) : isDeepStrictEqual(is, was) || lost.some(l => l.entry === id)) continue
    changes.push(is === undefined ? `${id} (from ${was.from}) is gone` : `${id}: ${JSON.stringify(was)} → ${JSON.stringify(is)}`)
  }
  if (!isDeepStrictEqual(mains.phaseC, now.phaseC)) changes.push(`phaseC: ${mains.phaseC.length} patterns → ${now.phaseC.length}`)
  return { losses, changes }
}

// One thing a registry gives up that an earlier one held, by the entry it is in: a
// check's id, or `input:<id>` for an external input.
// `now` is what it has instead: the later step, the lower `min`, the path lost, the need
// gained, or the input as it is; nothing for a check that is gone.
export interface Loss { entry: string, what: 'gone' | 'from' | 'min' | 'files' | 'needs' | 'input', now?: number | string, text: string }

// Everything `now` gives up of `was`: a check gone, moved later, with a lower `min`,
// without a `files` path, or with a new `needs`; an input gone or changed.
export function registryLosses (was: { checks: Registry, inputs: RequiredInputs }, now: { checks: Registry, inputs: RequiredInputs }): Loss[] {
  const out: Loss[] = []
  for (const [id, w] of Object.entries(was.checks)) {
    const is = Object.hasOwn(now.checks, id) ? now.checks[id] : undefined
    const add = (what: Loss['what'], text: string, value?: number | string): void => { out.push({ entry: id, what, ...(value === undefined ? {} : { now: value }), text: `${id}${text}` }) }
    if (is === undefined) { add('gone', ` (from ${w.from}) is gone`); continue }
    if (is.from > w.from) add('from', `: from ${w.from} → ${is.from}`, is.from)
    if ((is.min ?? 0) < (w.min ?? 0)) add('min', `: min ${w.min} → ${is.min ?? 0}`, is.min ?? 0)
    for (const f of w.files ?? []) if (!(is.files ?? []).includes(f)) add('files', `: lost files path "${f}"`, f)
    for (const n of is.needs ?? []) if (!(w.needs ?? []).includes(n)) add('needs', `: gained needs "${n}"`, n)
  }
  for (const [id, w] of Object.entries(was.inputs)) {
    const is = Object.hasOwn(now.inputs, id) ? now.inputs[id] : undefined
    if (is === undefined) out.push({ entry: `input:${id}`, what: 'input', now: 'gone', text: `input ${id} is gone` })
    else if (!isDeepStrictEqual(is, w)) out.push({ entry: `input:${id}`, what: 'input', now: JSON.stringify(is), text: `input ${id}: ${JSON.stringify(w)} → ${JSON.stringify(is)}` })
  }
  return out
}

// The checks removed for a reason, from `test/scope-changes.json`: each id the baseline
// holds and the registry does not, with a `gone` entry of its own whose reason passes
// `reasonProblem`. `problems` are the `gone` entries that may not stand: for a check still
// in the registry, given twice, or with a reason that does not pass. Throws where the file
// cannot be read or is not a list of entries, since nothing then says what was removed. An
// id neither here nor in the baseline is the step gate's to judge, which has the
// registry's history.
export function removedForReason (root: string, registry: Registry, baseline: Baseline): { removed: Map<string, string>, problems: string[] } {
  const removed = new Map<string, string>()
  const problems: string[] = []
  if (!fs.existsSync(path.join(root, PATHS.scopeChanges))) return { removed, problems }
  let list: unknown
  try { list = readJsonFile(root, PATHS.scopeChanges) } catch (e) { throw new Error(`cannot read ${PATHS.scopeChanges}: ${(e as Error).message}`) }
  if (!Array.isArray(list)) throw new Error(`${PATHS.scopeChanges} is not a list`)
  const seen = new Set<string>()
  for (const e of list as unknown[]) {
    const { entry, what, reason, ...rest } = (e ?? {}) as Record<string, unknown>
    if (typeof entry !== 'string' || typeof what !== 'string' || (what === 'gone' && Object.keys(rest).length > 0)) throw new Error(`${PATHS.scopeChanges}: ${String(JSON.stringify(e)).slice(0, 120)} is not an entry`)
    if (what !== 'gone') continue
    if (seen.has(entry)) problems.push(`${PATHS.scopeChanges}: ${entry} gone is there twice`)
    seen.add(entry)
    if (Object.hasOwn(registry, entry)) {
      problems.push(`${PATHS.scopeChanges}: gives a reason for "${entry} gone", and that was not lost; remove it`)
      continue
    }
    if (!Object.hasOwn(baseline.checks, entry)) continue
    const wrong = reasonProblem(reason)
    if (wrong === undefined) removed.set(entry, reason as string)
    else problems.push(`${PATHS.scopeChanges}: the reason for ${entry} gone ${wrong}`)
  }
  return { removed, problems }
}

// `removed` holds the checks `removedForReason` excuses.
export function baselineViolations (
  current: Registry,
  baseline: Baseline,
  inputs: RequiredInputs,
  phaseC: string[],
  removed: ReadonlyMap<string, string>,
  maxAddedFrom: number = LAST_STEP
): Violation[] {
  const out: Violation[] = []
  const v = (rule: BaselineRule, message: string) => out.push({ rule, message })

  for (const [id, base] of Object.entries(baseline.checks)) {
    if (!isBound(base)) continue
    const cur = current[id]
    if (!cur) {
      if (!removed.has(id)) v('ids-kept', `${id} is in the baseline (from ${base.from}) and no longer in the registry, with no reason that stands in ${PATHS.scopeChanges}`)
      continue
    }
    if (cur.from > base.from) {
      const p = reasonProblem(cur.deferred)
      if (p) v('from-deferred', `${id}: from moved ${base.from} → ${cur.from}, and its "deferred" ${p}`)
    }
    const baseMin = base.min ?? 0
    const curMin = cur.min ?? 0
    if (curMin < baseMin) {
      const p = reasonProblem(cur.minReason)
      if (p) v('min-reason', `${id}: min lowered ${baseMin} → ${curMin}, and its "minReason" ${p}`)
    }
    for (const n of cur.needs ?? []) {
      if (!(base.needs ?? []).includes(n)) v('needs-not-added', `${id}: gained needs "${n}", which its baseline entry did not have`)
    }
    for (const f of base.files ?? []) {
      if (!(cur.files ?? []).includes(f)) v('files-kept', `${id}: lost files path "${f}"`)
    }
  }

  for (const [id, base] of Object.entries(baseline.inputs)) {
    const cur = inputs[id]
    if (!cur) v('inputs-kept', `input ${id} is in the baseline and no longer in required-inputs.json`)
    else if (cur.source !== base.source) v('inputs-kept', `input ${id}: source changed "${base.source}" → "${cur.source}"`)
  }

  if (JSON.stringify(phaseC) !== JSON.stringify(baseline.phaseC)) {
    v('phase-c-unchanged', 'test/phase-c.json differs from the baseline\'s phaseC')
  }

  for (const [id, cur] of Object.entries(current)) {
    const matches = matchesAny(id, baseline.phaseC)
    if (cur.from >= PHASE_C_FROM && !matches) v('phase-c-boundary', `${id}: from ${cur.from}, but it matches no phase C pattern`)
    if (cur.from < PHASE_C_FROM && matches) v('phase-c-boundary', `${id}: matches a phase C pattern, but its from is ${cur.from}`)
    if (!(id in baseline.checks) && cur.from > maxAddedFrom) {
      v('added-from', `${id}: added after the baseline with from ${cur.from}; a check added later must have from ≤ ${maxAddedFrom}`)
    }
  }
  return out
}

// Structural validity of one entry. Unknown keys are refused so a typo such as
// "defered" cannot pass as a deferral.
const ENTRY_KEYS = new Set(['from', 'needs', 'min', 'minReason', 'deferred', 'suite', 'files'])

export function entryProblems (id: string, e: Entry, inputs: RequiredInputs): string[] {
  const out: string[] = []
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.has(k)) out.push(`${id}: unknown key "${k}"`)
  if (!Number.isInteger(e.from) || e.from < 1 || e.from > MAX_STEP) out.push(`${id}: from must be an integer 1–${MAX_STEP}`)
  if (e.min !== undefined && (!Number.isInteger(e.min) || e.min < 0)) out.push(`${id}: min must be a non-negative integer`)
  if (e.suite !== undefined && e.suite !== 'slow') out.push(`${id}: suite must be "slow" when present`)
  for (const n of e.needs ?? []) if (!(n in inputs)) out.push(`${id}: needs "${n}", which is not in required-inputs.json`)
  if (e.files !== undefined && (!Array.isArray(e.files) || e.files.some(f => typeof f !== 'string' || f === ''))) {
    out.push(`${id}: files must be a list of paths`)
  }
  if (!/^[a-z0-9][a-z0-9.-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+$/.test(id)) out.push(`${id}: not a well-formed check id`)
  return out
}
