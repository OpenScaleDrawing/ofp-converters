// Runs `npm test` and `npm run test:slow` side by side, for the gate, which waits on
// one process: node test/lib/run-both.ts <root> <time limit in ms> <results file>.
// Writes each run's exit code and output there when both have ended. Exit 0 when it
// did; whatever the runs did is in the file, and a run that did not end has no code.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { ChildResult } from './gate.ts'

const [root, limit, results] = process.argv.slice(2)

function run (slow: boolean): Promise<ChildResult> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(root, 'test/run.ts'), '--root', root, ...(slow ? ['--slow'] : [])], { stdio: ['ignore', 'pipe', 'ignore'], timeout: Number(limit) })
    const out: Buffer[] = []
    child.stdout.on('data', (b: Buffer) => out.push(b))
    let error = ''
    child.on('error', e => { error = `\n${e.message}` })
    child.on('close', code => resolve({ code, stdout: Buffer.concat(out).toString('utf8') + error }))
  })
}

const [normal, slow] = await Promise.all([run(false), run(true)])
fs.writeFileSync(results, JSON.stringify({ normal, slow }))
