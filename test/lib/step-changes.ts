// What the step gate checks beyond the gate's own rules: that nothing the build is
// held to was quietly given up. Checks lost or loosened, expected results changed,
// files stamped as reviewed, and the open batch moved are each found in git, by
// name, and each needs its reason in the repo or is printed with the commit that did
// it. See DESIGN-NOTES.md, "The step gate".

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { BASE_BRANCH, BASE_REMOTE, commitsTouching, type Git } from './gate.ts'
import { sha256 } from './manifest.ts'
import { PATHS, loadBaseline, loadRequiredInputs, readJsonFile, reasonProblem, registryLosses, type Loss, type Registry, type RequiredInputs } from './registry.ts'

export class NotChecked extends Error {}

export interface Repo { root: string, git: Git }

export interface Found { problems: string[], printed: string[] }

export function must (r: { ok: boolean, out: string, err: string }, what: string): string {
  if (!r.ok) throw new NotChecked(`${what}${r.err ? ` (${r.err})` : ''}`)
  return r.out.trim()
}

export const blobId = (bytes: Buffer): string => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')

const short = (sha: string): string => sha.slice(0, 12)

export function jsonAt <T> (repo: Repo, commit: string, rel: string): T {
  const text = must(repo.git(['show', `${commit}:${rel}`]), `cannot read ${rel} at ${short(commit)}`)
  try { return JSON.parse(text) as T } catch (e) { throw new NotChecked(`${rel} at ${short(commit)} is not JSON: ${(e as Error).message}`) }
}

// Every file at a commit, with its blob.
export function filesAt (repo: Repo, commit: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const l of must(repo.git(['ls-tree', '-r', commit]), `cannot list the files at ${short(commit)}`).split('\n')) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.*)$/.exec(l)
    if (m) out.set(m[2], m[1])
  }
  return out
}

// Where this branch left main, as the remote has main.
export function branchCut (repo: Repo): string {
  const main = must(repo.git(['ls-remote', '--exit-code', BASE_REMOTE, BASE_BRANCH]), `cannot ask ${BASE_REMOTE} for ${BASE_BRANCH}`).split(/\s+/)[0]
  return must(repo.git(['merge-base', 'HEAD', main]), `HEAD and ${BASE_REMOTE}'s main (${short(main)}) have no common commit here; fetch and run again`)
}

function touching (repo: Repo, range: string, paths: string[]): Exclude<ReturnType<typeof commitsTouching>, { err: string }>['commits'] {
  const r = commitsTouching(repo.git, range, paths)
  if ('err' in r) throw new NotChecked(`git log failed: ${r.err}`)
  return r.commits
}

// A ledger of reasons, or an empty one where the file does not exist.
function ledger (root: string, rel: string): Record<string, unknown> {
  if (!fs.existsSync(path.join(root, rel))) return {}
  let v: unknown
  try { v = readJsonFile(root, rel) } catch (e) { throw new NotChecked(`cannot read ${rel}: ${(e as Error).message}`) }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new NotChecked(`${rel} is not an object`)
  return v as Record<string, unknown>
}

const keysAre = (o: unknown, ...keys: string[]): o is Record<string, unknown> => typeof o === 'object' && o !== null && isDeepStrictEqual(Object.keys(o).sort(), [...keys].sort())

// Every value the open batch has had since the branch was cut, with the commit that
// set each; and every review record written since, with its commit. Neither says who
// did it, so each is printed for whoever reads the gate. Two are refused: a commit
// that opens a batch and writes a review record, which would let the work just
// stamped fall before the batch; and one that changes a file and its record together,
// which leaves no version of the file anyone else could have reviewed.
export function stampsAndBatches (repo: Repo, cut: string, statePath: string): Found & { batches: string[] } {
  const problems: string[] = []
  const printed: string[] = []
  const batches: string[] = []
  const commits = touching(repo, `${cut}..HEAD`, [statePath, PATHS.reviewStatus])
  for (const c of commits) {
    const by = `by ${short(c.sha)} ${c.date} ${c.subject}`
    const changes = (p: string): boolean => c.files.some(f => f.path === p)
    const stamped: string[] = []
    if (changes(PATHS.reviewStatus)) {
      type Status = Record<string, unknown>
      const now = jsonAt<Status>(repo, c.sha, PATHS.reviewStatus)
      const before = repo.git(['cat-file', '-e', `${c.sha}^:${PATHS.reviewStatus}`]).ok ? jsonAt<Status>(repo, `${c.sha}^`, PATHS.reviewStatus) : {}
      for (const p of [...new Set([...Object.keys(before), ...Object.keys(now)])].sort()) {
        if (isDeepStrictEqual(before[p], now[p])) continue
        // Its note counts for nothing, and is shown, since it may claim what the record does not.
        const note = (now[p] as { reviewed?: { note?: unknown } } | undefined)?.reviewed?.note
        printed.push(`${now[p] === undefined ? 'RECORD REMOVED' : 'STAMPED'} ${p} ${by}${note === undefined ? '' : `, its note: ${JSON.stringify(note)}`}`)
        if (now[p] !== undefined) stamped.push(p)
      }
    }
    if (changes(statePath)) {
      const v = jsonAt<{ batch?: unknown }>(repo, c.sha, statePath).batch
      printed.push(`BATCH ${typeof v === 'string' ? `set to ${short(v)}` : JSON.stringify(v)} ${by}`)
      if (typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)) batches.push(v)
      if (stamped.length > 0) problems.push(`${short(c.sha)} ${c.subject} both sets the batch and stamps ${stamped.length} file${stamped.length === 1 ? '' : 's'} (${stamped.slice(0, 3).join(', ')}); stamp them in a commit before it`)
    }
    if (stamped.length > 0) {
      const with_ = new Set(must(repo.git(['diff', '--name-only', '--no-renames', `${c.sha}^`, c.sha]), `cannot list what ${short(c.sha)} changes`).split('\n'))
      for (const p of stamped) if (with_.has(p)) problems.push(`${p} is changed and stamped by one commit, ${short(c.sha)} ${c.subject}; no one could review it in between`)
    }
  }
  return { problems, printed, batches }
}

// A check lost or loosened since any batch began, or against the baseline, with its
// reason: `test/scope-changes.json`, `{ "<check id>" | "input:<id>": { "what": [...],
// "reason": "…" } }`, or for a later `from` or a lower `min` the entry's own
// `deferred` or `minReason`. An entry there that names nothing lost is refused, so
// none can be written ahead of the loss.
export function scopeChanges (repo: Repo, registry: Registry, batches: readonly string[]): Found {
  const now = { checks: registry, inputs: loadRequiredInputs(repo.root) }
  const found = new Map<string, Loss & { since: string }>()
  const compare = (was: { checks: Registry, inputs: RequiredInputs }, since: string): void => {
    for (const l of registryLosses(was, now)) if (!found.has(`${l.entry} ${l.what} ${l.text}`)) found.set(`${l.entry} ${l.what} ${l.text}`, { ...l, since })
  }
  compare(loadBaseline(repo.root), 'the baseline')
  for (const b of new Set(batches)) compare({ checks: jsonAt(repo, b, PATHS.scope), inputs: jsonAt(repo, b, PATHS.requiredInputs) }, `the batch at ${short(b)}`)

  const problems: string[] = []
  const printed: string[] = []
  const reasons = ledger(repo.root, PATHS.scopeChanges)
  const used = new Set<string>()
  for (const l of found.values()) {
    const entry = Object.hasOwn(registry, l.entry) ? registry[l.entry] : undefined
    const own = l.what === 'from' ? entry?.deferred : l.what === 'min' ? entry?.minReason : undefined
    const r = reasons[l.entry]
    const listed = keysAre(r, 'what', 'reason') && Array.isArray(r.what) && r.what.includes(l.what)
    if (listed) used.add(`${l.entry} ${l.what}`)
    const reason = own ?? (listed ? r.reason : undefined)
    const wrong = reason === undefined ? `no reason is given in ${PATHS.scopeChanges}` : reasonProblem(reason)
    if (wrong !== undefined) problems.push(`${l.text}, against ${l.since}: ${reason === undefined ? wrong : `its reason ${wrong}`}`)
    else printed.push(`LOOSENED ${l.text}, against ${l.since}: ${String(reason)}`)
  }
  for (const [k, r] of Object.entries(reasons)) {
    if (!keysAre(r, 'what', 'reason') || !Array.isArray(r.what) || r.what.length === 0) { problems.push(`${PATHS.scopeChanges}: ${k} must be { "what": [...], "reason": "…" }`); continue }
    for (const w of r.what) if (!used.has(`${k} ${String(w)}`)) problems.push(`${PATHS.scopeChanges}: ${k} gives a reason for "${String(w)}", and nothing of that kind was lost; remove it`)
  }
  return { problems, printed }
}

// Files that say what the converter must do, worked out without it.
export const EXPECTED_RESULT = /^test\/(fixtures\/import\/[^/]+\/(oracle\.json|expected\.json|expected\.loss-report\.txt)|expected\/(core-values|reports)\/.+)$/

// Expected results that differ from how they stood when the batch began, or, where
// they came later, from how they were first added. Each needs its reason and the
// section of the mapping it follows from: `test/expected-changes.json`,
// `{ "<path>": { "sha256": "<the file now>" | "gone", "mapping": ["5.2"], "reason": "…" } }`.
// The hash ties the reason to one version of the file.
export function expectedChanges (repo: Repo, since: string): Found {
  const problems: string[] = []
  const printed: string[] = []
  const reasons = ledger(repo.root, PATHS.expectedChanges)
  const atStart = filesAt(repo, since)
  const first = new Map([...atStart].filter(([p]) => EXPECTED_RESULT.test(p)))
  for (const c of touching(repo, `${since}..HEAD`, ['test/fixtures/import', 'test/expected/core-values', 'test/expected/reports'])) {
    for (const f of c.files) if (EXPECTED_RESULT.test(f.path) && !first.has(f.path) && !/^0+$/.test(f.blob)) first.set(f.path, f.blob)
  }
  const changed = new Set<string>()
  for (const [p, blob] of [...first].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let bytes: Buffer | undefined
    try { bytes = fs.readFileSync(path.join(repo.root, p)) } catch {}
    if (bytes !== undefined && blobId(bytes) === blob) continue
    changed.add(p)
    const now = bytes === undefined ? 'gone' : sha256(bytes)
    const what = `${p} ${bytes === undefined ? 'is gone' : 'has changed'} since it was ${atStart.has(p) ? 'there when the batch began' : 'first added'}`
    const r = reasons[p]
    if (r === undefined) { problems.push(`${what}; give the reason and the mapping's section in ${PATHS.expectedChanges}`); continue }
    const wrong = !keysAre(r, 'sha256', 'mapping', 'reason') ? 'must be { "sha256", "mapping", "reason" }'
      : r.sha256 !== now ? 'is for another version of the file'
        : !Array.isArray(r.mapping) || r.mapping.length === 0 || !r.mapping.every(m => typeof m === 'string' && /^\d+(\.\d+)*$/.test(m)) ? 'names no section of the mapping'
          : reasonProblem(r.reason) !== undefined ? `has a reason that ${reasonProblem(r.reason)}` : undefined
    if (wrong !== undefined) problems.push(`${what}; its entry in ${PATHS.expectedChanges} ${wrong}`)
    else printed.push(`EXPECTED RESULT CHANGED ${p}: mapping ${(r as { mapping: string[] }).mapping.join(', ')}: ${String((r as { reason: string }).reason)}`)
  }
  for (const p of Object.keys(reasons)) if (!changed.has(p)) printed.push(`${PATHS.expectedChanges}: ${p} has not changed in this batch`)
  return { problems, printed }
}

// What is not in a commit: the gate reads the files as they lie, so a file left out
// of the commit would pass here and be missing everywhere else.
export function uncommitted (repo: Repo): string[] {
  return must(repo.git(['-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all']), 'git status failed').split('\n').filter(Boolean).map(l => l.trim())
}
