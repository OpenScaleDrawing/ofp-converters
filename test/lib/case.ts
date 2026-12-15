// What a test case is, how it reports, and the helpers every suite uses.
//
// A case passes by returning. It fails by throwing CheckFailed (or a node:assert
// AssertionError). Anything else it throws means it did not run: a DidNotRun, an
// Awaiting, or any unexpected error. So a case that crashes never counts as a pass,
// and never as an ordinary failure either. An Awaiting names the external inputs it
// is waiting for; the runner accepts it only if each of them really is an external
// input and really is absent (anything else it reports as a failure).

import fs from 'node:fs'
import path from 'node:path'
import { AssertionError } from 'node:assert'

export class CheckFailed extends Error {}
export class DidNotRun extends Error {}
export class Awaiting extends Error {
  readonly inputs: string[]
  constructor (message: string, inputs: string[]) {
    super(message)
    this.inputs = inputs
  }
}

export function fail (message: string): never {
  throw new CheckFailed(message)
}

export function check (condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message)
}

export type Outcome = 'pass' | 'fail' | 'didnotrun' | 'awaiting'

export function classify (error: unknown): { outcome: Outcome, reason: string, inputs?: string[] } {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof CheckFailed || error instanceof AssertionError) return { outcome: 'fail', reason: message }
  if (error instanceof Awaiting) return { outcome: 'awaiting', reason: message, inputs: error.inputs }
  if (error instanceof DidNotRun) return { outcome: 'didnotrun', reason: message }
  return { outcome: 'didnotrun', reason: `threw: ${message}` }
}

export interface CaseContext {
  root: string
  // Report how many items a set check covered; the runner compares it with `min`.
  count (n: number): void
  readFixture (rel: string): Buffer
  readText (rel: string): string
  readJson (rel: string): unknown
  parseJson (text: string, what: string): unknown
}

export interface Case {
  id: string
  run (c: CaseContext): void | Promise<void>
}

export interface SuiteContext {
  root: string
  buildStep: number
}

export type Suite = (s: SuiteContext) => Case[] | Promise<Case[]>

export function makeCaseContext (root: string): CaseContext & { items: number | undefined } {
  const c = {
    root,
    items: undefined as number | undefined,
    count (n: number) { c.items = (c.items ?? 0) + n },
    readFixture (rel: string): Buffer {
      const p = path.join(root, rel)
      try {
        return fs.readFileSync(p)
      } catch (e) {
        throw new DidNotRun(`cannot read ${rel}: ${(e as Error).message}`)
      }
    },
    readText (rel: string): string {
      return c.readFixture(rel).toString('utf8')
    },
    readJson (rel: string): unknown {
      return c.parseJson(c.readText(rel), rel)
    },
    parseJson (text: string, what: string): unknown {
      try {
        return JSON.parse(text)
      } catch (e) {
        throw new DidNotRun(`${what} is not JSON: ${(e as Error).message}`)
      }
    }
  }
  return c
}
