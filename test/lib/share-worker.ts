// One of the processes a suite's cases are shared among (shared-out.ts):
// node test/lib/share-worker.ts <suite> <root>. Loads the suite, then runs each case
// it is sent and sends back how it went.

import { DidNotRun, classify, makeCaseContext, type Case } from './case.ts'
import { loadBuildStep } from './registry.ts'
import type { Done } from './shared-out.ts'

const [suite, root] = process.argv.slice(2)
const send = (m: object): void => { process.send!(m) }

// An error no case caught must not pass for the case's own result: the process ends,
// and the case it was running did not run.
for (const kind of ['uncaughtException', 'unhandledRejection'] as const) process.on(kind, e => { process.stderr.write(`${kind}: ${e instanceof Error ? e.stack : String(e)}\n`, () => process.exit(1)) })

const mod = await import(suite) as { default: (s: { root: string, buildStep: number }) => Case[] | Promise<Case[]> }
const cases = new Map((await mod.default({ root, buildStep: loadBuildStep(root) })).map(c => [c.id, c]))
process.on('message', async (m: { id: string }) => {
  const ctx = makeCaseContext(root)
  let r: Pick<Done, 'outcome' | 'reason' | 'inputs'> = { outcome: 'pass', reason: '' }
  try {
    const c = cases.get(m.id)
    if (c === undefined) throw new DidNotRun('the suite, loaded again, does not have this case')
    await c.run(ctx)
    // Let what the case left pending fail while it is still the case being run.
    await new Promise(resolve => setImmediate(resolve))
  } catch (e) {
    r = classify(e)
  }
  send({ id: m.id, items: ctx.items, ...r })
})
send({ ready: true })
