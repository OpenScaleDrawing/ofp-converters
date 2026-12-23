// Each conversion runs in a process of its own (`worker.ts`), with a limit on its memory and
// on its time, so that a file made to exhaust either stops its own conversion and nothing
// else: the command line goes on, says why in its own words, and in a download converts the
// drawings that follow. A process, not a thread: a thread's limit does not hold against a
// parser that allocates without stopping, and the whole program goes down with it. A worker
// that stopped is replaced for the next job; one that answered is kept, so that a download's
// drawings do not each pay for starting one.

import { fork, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Asset, Report, simpledraw } from '../index.ts'
import type { Format } from './inputs.ts'

export interface Limits {
  // The most memory a conversion's own objects may take, in MiB (V8's old generation).
  memoryMiB: number
  // The longest a conversion may take, in seconds.
  seconds: number
  // The most one run may write from a data download, its outputs and their reports, in
  // bytes; absent, `MAX_WRITTEN_BYTES` (`download.ts`). Given only by tests, to meet it sooner.
  downloadWrittenBytes?: number
}

// An honest drawing of 50,000 elements, the most the converter reads, converts in half this
// memory and a fifth of this time on an ordinary laptop (DESIGN-NOTES.md, "Limits on each
// conversion").
export const CONVERSION_LIMITS: Limits = { memoryMiB: 2048, seconds: 900 }

interface Names { sourceName: string, outputName: string, packageName?: string }

export type Job =
  | { kind: 'read', file: string, from?: Format }
  | { kind: 'export', names: Names, images?: string }
  | { kind: 'import', names: Names }
  | { kind: 'package', zip: string, names: Names }
  | { kind: 'drawing', zip: string, entry: string, names: Names }

export type Stopped = { kind: 'stopped', why: 'memory' | 'time' | 'internal' }

export type Answer = (
  | { kind: 'read', format: Format | undefined }
  // `missing`: of a drawing in a download, the pictures it shows that the zip does not hold.
  | { kind: 'exported', bytes: Uint8Array, assets: Asset[], report: Report, reportText: string, missing?: string[] }
  | { kind: 'refused', message: string, report: Report }
  | { kind: 'imported', result: ReturnType<typeof simpledraw.fromOfp> }
  | { kind: 'entry', problem: 'too large' | 'damaged' }
  | { kind: 'input-refused', message: string }
  | { kind: 'zip-refused', message: string }
  | Stopped
  // `read`: of a drawing in a download, each zip entry read for it and the bytes it unpacked to.
) & { read?: [string, number][] }

// Why a conversion was stopped at a limit, to follow its subject: "the drawing needs more
// memory than…".
export function overLimit (why: 'memory' | 'time', limits: Limits): string {
  if (why === 'memory') return `needs more memory than this converter gives one conversion (${limits.memoryMiB} MiB)`
  return `takes longer than this converter gives one conversion (${limits.seconds >= 120 ? `${limits.seconds / 60} minutes` : `${limits.seconds} seconds`})`
}

export const INTERNAL = 'the converter stopped on an internal error'

const WORKER = fileURLToPath(new URL(`./worker${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url))
// What V8 prints when a process runs out of memory, among what its process wrote to stderr.
const OUT_OF_MEMORY = /heap out of memory|Allocation failed/i
// The most of a worker's stderr kept, to tell how it stopped.
const MAX_STDERR = 64 * 1024

export class Isolated {
  private worker: ChildProcess | undefined
  // What the worker wrote to stderr, the last of it.
  private stderr = ''
  readonly limits: Limits

  constructor (limits: Limits = CONVERSION_LIMITS) {
    this.limits = limits
  }

  private start (): ChildProcess {
    const w = fork(WORKER, [], {
      execArgv: [...process.execArgv, `--max-old-space-size=${this.limits.memoryMiB}`],
      // What the runtime prints from it (a warning, a failure) is not the converter's to
      // show; it is read only to tell how the worker stopped.
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'advanced'
    })
    this.stderr = ''
    w.stderr!.setEncoding('utf8')
    w.stderr!.on('data', (d: string) => { this.stderr = (this.stderr + d).slice(-MAX_STDERR) })
    return w
  }

  // Runs one job, and resolves with its answer or with why it was stopped; it never rejects.
  do (job: Job): Promise<Answer> {
    const w = this.worker ??= this.start()
    return new Promise(resolve => {
      const settle = (a: Answer): void => {
        clearTimeout(timer)
        w.off('message', onMessage)
        w.off('exit', onExit)
        w.off('error', onError)
        resolve(a)
      }
      const stop = (why: Stopped['why']): void => {
        if (this.worker === w) this.worker = undefined
        w.kill()
        settle({ kind: 'stopped', why })
      }
      const onMessage = (a: unknown): void => { settle(a as Answer) }
      // Its stderr may still be arriving: it is read once the stream has ended.
      const onExit = (): void => {
        if (this.worker === w) this.worker = undefined
        clearTimeout(timer)
        const told = (): void => { settle({ kind: 'stopped', why: OUT_OF_MEMORY.test(this.stderr) ? 'memory' : 'internal' }) }
        if (w.stderr!.readableEnded) told()
        else w.stderr!.once('end', told)
      }
      const onError = (): void => { stop('internal') }
      const timer = setTimeout(() => { stop('time') }, this.limits.seconds * 1000)
      w.on('message', onMessage)
      w.on('exit', onExit)
      w.on('error', onError)
      w.send(job)
    })
  }

  async close (): Promise<void> {
    const w = this.worker
    this.worker = undefined
    if (w === undefined || w.exitCode !== null) return
    await new Promise<void>(resolve => {
      w.once('exit', () => { resolve() })
      w.kill()
    })
  }
}
