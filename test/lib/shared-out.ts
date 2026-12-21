// A suite's cases shared among a few processes. The self-tests of the gate each build
// git repositories of their own and share nothing, so they need not wait for each
// other. The cases keep their ids, and each still runs once, reports by itself and
// counts by itself; only where it runs differs.
//
// A suite wraps its cases: `sharedOut(import.meta.url, cases)`. The first one the
// runner asks for starts the processes, each of which loads the same suite and takes
// the next case not yet taken. One whose process dies, or that none is left to take,
// did not run.

import { fork, type ChildProcess } from 'node:child_process'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { Awaiting, CheckFailed, DidNotRun, type Case, type Outcome } from './case.ts'
import { loadBuildStep, loadRegistry } from './registry.ts'

// The gate runs the two suites side by side, and each case starts git after git, so
// both together keep to the machine's processors.
export const PROCESSES = Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2) - 1))

export interface Done { id: string, outcome: Outcome, reason: string, items: number | undefined, inputs?: string[] }

// Set in the processes this starts, where a suite's cases are the cases themselves.
export const IN_SHARE = 'OFPC_CASE_SHARE'

export function sharedOut (suite: string, cases: Case[], processes = PROCESSES): Case[] {
  if (process.env[IN_SHARE] !== undefined || processes < 2) return cases
  let results: Map<string, Promise<Done>> | undefined
  const start = (root: string): Map<string, Promise<Done>> => {
    // Only what the runner will ask for: a case of a later step is not run.
    const registry = loadRegistry(root)
    const step = loadBuildStep(root)
    const wanted = cases.filter(c => Object.hasOwn(registry, c.id) && registry[c.id].from <= step)
    const settle = new Map<string, (d: Done) => void>()
    const out = new Map(wanted.map(c => [c.id, new Promise<Done>(resolve => settle.set(c.id, resolve))]))
    // In the order the runner asks for them, so that none waits long for its turn.
    const queue = wanted.map(c => c.id).sort()
    const didNotRun = (id: string, reason: string): void => settle.get(id)!({ id, outcome: 'didnotrun', reason, items: undefined })
    let alive = 0
    const next = (child: ChildProcess): string | undefined => {
      const id = queue.shift()
      if (id === undefined) child.disconnect()
      else child.send({ id })
      return id
    }
    for (let i = 0; i < processes; i++) {
      const child = fork(fileURLToPath(new URL('./share-worker.ts', import.meta.url)), [suite, root], { env: { ...process.env, [IN_SHARE]: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
      let current: string | undefined
      let err = ''
      alive++
      child.stderr!.on('data', b => { err = (err + String(b)).slice(-2000) })
      child.on('message', m => {
        if (typeof m === 'object' && m !== null && 'id' in m) { settle.get((m as Done).id)?.(m as Done); current = undefined }
        current = next(child)
      })
      const ended = (why: string): void => {
        if (alive === 0) return
        if (current !== undefined) didNotRun(current, `the process running it ${why}${err === '' ? '' : `: ${err}`}`)
        current = undefined
      }
      child.on('error', e => ended(`could not go on (${e.message})`))
      child.on('exit', (code, signal) => {
        ended(`ended (${signal ?? `code ${code}`})`)
        alive--
        if (alive === 0) for (const id of queue.splice(0)) didNotRun(id, `no process was left to run it${err === '' ? '' : `: ${err}`}`)
      })
    }
    return out
  }
  return cases.map(c => ({
    id: c.id,
    async run (ctx) {
      results ??= start(ctx.root)
      const shared = results.get(c.id)
      if (shared === undefined) return await c.run(ctx)
      const r = await shared
      if (r.outcome === 'fail') throw new CheckFailed(r.reason)
      if (r.outcome === 'awaiting') throw new Awaiting(r.reason, r.inputs ?? [])
      if (r.outcome !== 'pass') throw new DidNotRun(r.reason)
      if (r.items !== undefined) ctx.count(r.items)
    }
  }))
}
