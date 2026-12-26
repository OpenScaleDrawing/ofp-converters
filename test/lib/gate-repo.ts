// Throwaway git repositories for the self-tests of the gate and of `gate:step`:
// git with an identity of its own, bare repositories standing in for the remote,
// and the output a test run would give, so that no check has to run.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { ChildResult } from './gate.ts'
import type { Registry } from './registry.ts'
import { remove, tempRoot } from './synthetic.ts'

// After a commit git starts another process to see whether the repository wants
// packing, which none of these lives long enough to need.
const NO_UPKEEP = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0']

export function git (root: string, ...args: string[]): string {
  return gitIn(root, undefined, ...args)
}

export function gitIn (root: string, input: string | undefined, ...args: string[]): string {
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=gate-test', '-c', 'user.email=gate-test@example.invalid', '-c', 'core.autocrlf=false', ...NO_UPKEEP, ...args], { encoding: 'utf8', input })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

export function commit (root: string, message: string, ...paths: string[]): string {
  git(root, 'add', '-A', '--', ...(paths.length > 0 ? paths : ['.']))
  git(root, 'commit', '-q', '-m', message)
  return git(root, 'rev-parse', 'HEAD')
}

// Bare repositories standing in for the remote; `removeRemotes` after each test.
const remotes: string[] = []

export function newRemote (): string {
  const bare = tempRoot('gate-origin')
  remotes.push(bare)
  git(bare, 'init', '-q', '--template=', '--bare', '-b', 'main')
  return bare
}

export function removeRemotes (): void {
  for (const bare of remotes.splice(0)) remove(bare)
}

// Points the test repository's origin at a fresh remote with these branches.
export function originAt (r: string, branches: Record<string, string>): void {
  const bare = newRemote()
  for (const [name, commit] of Object.entries(branches)) git(r, 'push', '-q', bare, `${commit}:refs/heads/${name}`)
  git(r, 'remote', 'set-url', 'origin', bare)
}

export function editJson (root: string, rel: string, f: (v: any) => void): void {
  const p = path.join(root, rel)
  const v = JSON.parse(fs.readFileSync(p, 'utf8'))
  f(v)
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
}

export function passingChildren (registry: Registry, through: number): { normal: string[], slow: string[] } {
  const normal: string[] = []
  const slow: string[] = []
  for (const [id, e] of Object.entries(registry)) {
    if (e.from > through) continue
    ;(e.suite === 'slow' ? slow : normal).push(`PASS ${id}`)
  }
  return { normal, slow }
}

// The summary line and exit code the runner would give these check lines.
export function child (lines: string[]): ChildResult {
  const n = (label: string): number => lines.filter(l => l.startsWith(`${label} `)).length
  const [p, f, d, a] = [n('PASS'), n('FAIL'), n('DIDNOTRUN'), n('AWAITING')]
  const code = f ? 1 : d || p + f === 0 ? 2 : 0
  return { code, stdout: [...lines, `ran=${p + f} passed=${p} failed=${f} didnotrun=${d} awaiting=${a} pending=0`].join('\n') + '\n' }
}
