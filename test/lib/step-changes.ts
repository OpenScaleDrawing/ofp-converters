// What the step gate checks beyond the gate's own rules: that nothing the build is
// held to was quietly given up. Checks lost or loosened, expected results changed,
// files stamped as reviewed, and the open batch moved are each found in git, by
// name, and each needs its reason in the repo or is printed with the commit that did
// it. See DESIGN-NOTES.md, "The step gate".

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { printable } from '../../src/simpledraw/report/format.ts'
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
function ledger (root: string, rel: string, empty: unknown): unknown {
  if (!fs.existsSync(path.join(root, rel))) return empty
  try { return readJsonFile(root, rel) } catch (e) { throw new NotChecked(`cannot read ${rel}: ${(e as Error).message}`) }
}

const keysAre = (o: unknown, ...keys: string[]): o is Record<string, unknown> => typeof o === 'object' && o !== null && isDeepStrictEqual(Object.keys(o).sort(), [...keys].sort())

// Every value the open batch has had since the branch was cut, with the commit that
// set each; and every review record written since, with its commit. Neither says who
// did it, so each is printed for whoever reads the gate. Two are refused: a commit
// that opens a batch and writes a review record, which would let the work just
// stamped fall before the batch; and one that changes a file and its record together,
// which leaves no version of the file anyone else could have reviewed.
export function stampsAndBatches (repo: Repo, cut: string, statePath: string): Found {
  const problems: string[] = []
  const printed: string[] = []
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
      if (stamped.length > 0) problems.push(`${short(c.sha)} ${c.subject} both sets the batch and stamps ${stamped.length} file${stamped.length === 1 ? '' : 's'} (${stamped.slice(0, 3).join(', ')}); stamp them in a commit before it`)
    }
    if (stamped.length > 0) {
      const with_ = new Set(must(repo.git(['diff', '--name-only', '--no-renames', `${c.sha}^`, c.sha]), `cannot list what ${short(c.sha)} changes`).split('\n'))
      for (const p of stamped) if (with_.has(p)) problems.push(`${p} is changed and stamped by one commit, ${short(c.sha)} ${c.subject}; no one could review it in between`)
    }
  }
  return { problems, printed }
}

// Files at many commits, read by one git: undefined where the commit has no such file.
function contentsAt (repo: Repo, specs: readonly string[]): (string | undefined)[] {
  if (specs.length === 0) return []
  const all = Buffer.from(must(repo.git(['cat-file', '--batch'], specs.join('\n') + '\n'), 'cannot read the files\' earlier versions') + '\n', 'utf8')
  const out: (string | undefined)[] = []
  let at = 0
  for (const spec of specs) {
    const end = all.indexOf(10, at)
    const head = all.toString('utf8', at, end)
    at = end + 1
    if (head.endsWith(' missing')) { out.push(undefined); continue }
    const size = Number(/^[0-9a-f]+ blob (\d+)$/.exec(head)?.[1] ?? NaN)
    if (Number.isNaN(size)) throw new NotChecked(`git gave "${head}" for ${spec}`)
    out.push(all.toString('utf8', at, at + size))
    at += size + 1
  }
  return out
}

const parsed = (text: string | undefined, what: string): unknown => {
  if (text === undefined) return undefined
  try { return JSON.parse(text) } catch (e) { throw new NotChecked(`${what} is not JSON: ${(e as Error).message}`) }
}

// Every version a file has had on this branch, from where it left main, which is
// main's own, to the last commit; oldest first.
function versions (repo: Repo, cut: string, rel: string): { commit: string, by: string, value: unknown }[] {
  const commits = touching(repo, `${cut}..HEAD`, [rel])
  const at = [{ commit: cut, by: 'main\'s' }, ...commits.map(c => ({ commit: c.sha, by: `${short(c.sha)} ${c.date} ${c.subject}` }))]
  const texts = contentsAt(repo, at.map(a => `${a.commit}:${rel}`))
  return at.map((a, i) => ({ ...a, value: parsed(texts[i], `${rel} at ${short(a.commit)}`) }))
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// Each edit of a ledger's entry after it was first given, or its removal, with the commit
// that made it: a reason rewritten after it was read is otherwise shown as it now stands.
// A commit is held to its own parents, not to the one before it in the list, which may be
// another line of work's; and a merge to each of them, since it may take one side's file
// whole. `entriesOf` gives the entries by what each is for.
function ledgerEdits (repo: Repo, cut: string, rel: string, entriesOf: (v: unknown) => Map<string, unknown>): string[] {
  const commits = must(repo.git(['log', '--reverse', '--topo-order', '--full-history', '--format=%H%x02%P%x02%cs%x02%s', `${cut}..HEAD`, '--', rel]), `cannot list the commits of ${rel}`).split('\n').filter(Boolean).map(l => {
    const [sha, parents, date, subject] = l.split('\x02')
    return { sha, parents: parents.split(' ').filter(Boolean), by: `${short(sha)} ${date} ${subject}` }
  })
  const needed = [...new Set(commits.flatMap(c => [c.sha, ...c.parents]))]
  const texts = contentsAt(repo, needed.map(sha => `${sha}:${rel}`))
  const entries = new Map(needed.map((sha, i) => [sha, entriesOf(parsed(texts[i], `${rel} at ${short(sha)}`))]))
  const out = new Set<string>()
  for (const c of commits) {
    const now = entries.get(c.sha)!
    for (const p of c.parents) for (const [k, was] of entries.get(p)!) if (!isDeepStrictEqual(now.get(k), was)) out.add(`REASON ${now.has(k) ? 'REWRITTEN' : 'REMOVED'} in ${rel} for ${k} by ${c.by}`)
  }
  return [...out]
}

const lossKey = (e: { entry?: unknown, what?: unknown, now?: unknown }): string => [e.entry, e.what, e.now].filter(x => x !== undefined).join(' ')

// A check lost or loosened against the baseline, main's registry, or any version the
// registry has had on this branch, each with its reason in `test/scope-changes.json`:
// `[{ "entry": "<check id>" | "input:<id>", "what": "gone" | "from" | "min" | "files" |
// "needs" | "input", "now": <what it has instead>, "reason": "…" }]`. An entry is for that
// one loss: a lower `min` again, or another path lost, is another. The registry's own
// `deferred` and `minReason` do not stand for it, since they stay as they are when the
// value moves on. An entry that names nothing lost is refused, so none can be written
// ahead of the loss.
export function scopeChanges (repo: Repo, registry: Registry, cut: string): Found {
  const now = { checks: registry, inputs: loadRequiredInputs(repo.root) }
  const found = new Map<string, Loss & { since: string }>()
  const compare = (was: { checks: Registry, inputs: RequiredInputs }, since: string): void => {
    for (const l of registryLosses(was, now)) if (!found.has(lossKey(l))) found.set(lossKey(l), { ...l, since })
  }
  compare(loadBaseline(repo.root), 'the baseline')
  for (const v of versions(repo, cut, PATHS.scope)) if (v.value !== undefined) compare({ checks: v.value as Registry, inputs: {} }, `the registry at ${v.by}`)
  for (const v of versions(repo, cut, PATHS.requiredInputs)) if (v.value !== undefined) compare({ checks: {}, inputs: v.value as RequiredInputs }, `the inputs at ${v.by}`)

  const problems: string[] = []
  const reasons = ledger(repo.root, PATHS.scopeChanges, [])
  if (!Array.isArray(reasons)) throw new NotChecked(`${PATHS.scopeChanges} is not a list`)
  const byKey = new Map<string, unknown>()
  for (const r of reasons as unknown[]) {
    const plain = keysAre(r, 'entry', 'what', 'reason') && r.what === 'gone'
    if (!plain && !(keysAre(r, 'entry', 'what', 'now', 'reason') && r.what !== 'gone')) { problems.push(`${PATHS.scopeChanges}: ${JSON.stringify(r).slice(0, 120)} must be { "entry", "what", "now", "reason" }, without "now" for a check that is gone`); continue }
    const k = lossKey(r)
    if (byKey.has(k)) problems.push(`${PATHS.scopeChanges}: ${k} is there twice`)
    byKey.set(k, r.reason)
    if (!found.has(k)) problems.push(`${PATHS.scopeChanges}: gives a reason for "${k}", and that was not lost; remove it`)
  }
  const printed: string[] = []
  for (const [k, l] of found) {
    const reason = byKey.get(k)
    const wrong = byKey.has(k) ? reasonProblem(reason) : undefined
    if (!byKey.has(k)) problems.push(`${l.text}, against ${l.since}: no reason is given for this in ${PATHS.scopeChanges}`)
    else if (wrong !== undefined) problems.push(`${l.text}, against ${l.since}: its reason ${wrong}`)
    else printed.push(printable(`LOOSENED ${l.text}, against ${l.since}: ${String(reason)}`))
  }
  printed.push(...ledgerEdits(repo, cut, PATHS.scopeChanges, v => new Map((Array.isArray(v) ? v : []).filter(isRecord).map(r => [lossKey(r), r]))))
  return { problems, printed }
}

// Files that say what the converter must do, worked out without it, and the inputs they
// are for.
export const EXPECTED_RESULT = /^test\/(fixtures\/import\/[^/]+\/(oracle\.json|expected\.json|expected\.loss-report\.txt|input\.ofp\.(json|zip))|fixtures\/(simpledraw\/(forward|samples)|stage2|llm)\/(?!manifest\.json$)[^/]+\.json|expected\/(core-values|reports)\/.+)$/
const EXPECTED_DIRS = ['test/fixtures/import', 'test/fixtures/simpledraw', 'test/fixtures/stage2', 'test/fixtures/llm', 'test/expected/core-values', 'test/expected/reports']

// The sections of the mapping, by the numbers its headings have: from the file given, or
// from the workspace this repository is checked out in, where there is one.
export function mappingSections (root: string, file?: string): { from: string, sections: Set<string> } | undefined {
  const candidates: string[] = file === undefined ? [] : [file]
  if (file === undefined) {
    for (let dir = path.resolve(root); path.dirname(dir) !== dir; dir = path.dirname(dir)) {
      const reports = path.join(dir, 'claude/reports')
      if (fs.existsSync(reports)) candidates.push(...fs.readdirSync(reports).sort().map(d => path.join(reports, d, 'mapping.md')))
    }
  }
  const from = candidates.find(f => fs.existsSync(f))
  if (from === undefined) {
    if (file !== undefined) throw new NotChecked(`there is no mapping at ${file}`)
    return undefined
  }
  const sections = new Set([...fs.readFileSync(from, 'utf8').matchAll(/^#{2,5} (\d+(?:\.\d+)*)\.? /gm)].map(m => m[1]))
  if (sections.size === 0) throw new NotChecked(`${from} has no numbered sections`)
  return { from, sections }
}

// Expected results, and fixtures' inputs, that differ from their first version: main's
// where this branch began with them, else the one that added them. The open batch has
// no say in it. Each needs its reason and the section of the mapping it follows from:
// `test/expected-changes.json`,
// `{ "<path>": { "sha256": "<the file now>" | "gone", "mapping": ["5.2"], "reason": "…" } }`.
// The hash ties the reason to one version of the file.
export function expectedChanges (repo: Repo, cut: string, mapping: ReturnType<typeof mappingSections>): Found {
  const problems: string[] = []
  const printed: string[] = []
  const reasons = ledger(repo.root, PATHS.expectedChanges, {})
  if (!isRecord(reasons)) throw new NotChecked(`${PATHS.expectedChanges} is not an object`)
  const atCut = filesAt(repo, cut)
  const first = new Map([...atCut].filter(([p]) => EXPECTED_RESULT.test(p)))
  for (const c of touching(repo, `${cut}..HEAD`, EXPECTED_DIRS)) {
    for (const f of c.files) if (EXPECTED_RESULT.test(f.path) && !first.has(f.path) && !/^0+$/.test(f.blob)) first.set(f.path, f.blob)
  }
  const changed = new Set<string>()
  const unchecked = new Set<string>()
  for (const [p, blob] of [...first].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let bytes: Buffer | undefined
    try { bytes = fs.readFileSync(path.join(repo.root, p)) } catch {}
    if (bytes !== undefined && blobId(bytes) === blob) continue
    changed.add(p)
    const now = bytes === undefined ? 'gone' : sha256(bytes)
    const what = `${p} ${bytes === undefined ? 'is gone' : 'has changed'} since ${atCut.has(p) ? 'this branch left main' : 'it was first added'}`
    const r = reasons[p]
    if (r === undefined) { problems.push(`${what}; give the reason and the mapping's section in ${PATHS.expectedChanges}`); continue }
    const wrong = !keysAre(r, 'sha256', 'mapping', 'reason') ? 'must be { "sha256", "mapping", "reason" }'
      : r.sha256 !== now ? 'is for another version of the file'
        : !Array.isArray(r.mapping) || r.mapping.length === 0 || !r.mapping.every(m => typeof m === 'string' && /^\d+(\.\d+)*$/.test(m)) ? 'names no section of the mapping'
          : mapping !== undefined && r.mapping.some(m => !mapping.sections.has(m as string)) ? `names section ${r.mapping.filter(m => !mapping.sections.has(m as string)).join(', ')}, which the mapping does not have`
            : reasonProblem(r.reason) !== undefined ? `has a reason that ${reasonProblem(r.reason)}` : undefined
    if (wrong !== undefined) { problems.push(`${what}; its entry in ${PATHS.expectedChanges} ${wrong}`); continue }
    const cited = (r as { mapping: string[] }).mapping
    if (mapping === undefined) for (const m of cited) unchecked.add(m)
    printed.push(`EXPECTED RESULT CHANGED ${p}: mapping ${cited.join(', ')}: ${String((r as { reason: string }).reason)}`)
  }
  if (unchecked.size > 0) printed.push(`UNCHECKED: no mapping was found to look up the sections cited (${[...unchecked].sort().join(', ')}); give it with --mapping`)
  for (const p of Object.keys(reasons)) if (!changed.has(p)) problems.push(`${PATHS.expectedChanges}: gives a reason for ${p}, which has not changed; remove it`)
  printed.push(...ledgerEdits(repo, cut, PATHS.expectedChanges, v => new Map(isRecord(v) ? Object.entries(v) : [])))
  return { problems, printed }
}

// What is not in a commit: the gate reads the files as they lie, so a file left out
// of the commit would pass here and be missing everywhere else.
export function uncommitted (repo: Repo): string[] {
  return must(repo.git(['-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all']), 'git status failed').split('\n').filter(Boolean).map(l => l.trim())
}
