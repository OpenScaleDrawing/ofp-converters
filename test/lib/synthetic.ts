// Throwaway repositories for the harness's self-tests: each test builds a small
// registry, suites and fixtures in a temporary folder, makes one rule fail, and
// asserts the exact outcome and exit code.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { check } from './case.ts'
import type { RunResult } from './runner.ts'
import type { Outcome } from './case.ts'
import type { Registry, RequiredInputs } from './registry.ts'

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

// A module of this repo, as an import specifier a temporary suite can use.
export function repoModule (rel: string): string {
  return pathToFileURL(path.join(REPO, rel)).href
}

export function tempRoot (label: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ofpc-${label}-`))
}

export function remove (dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

export function write (root: string, rel: string, content: string | Buffer | object): void {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const data = typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2) + '\n'
  fs.writeFileSync(p, data)
}

export interface RootSpec {
  scope: Registry
  step?: number
  inputs?: RequiredInputs
  suites?: Record<string, string>
  files?: Record<string, string | object>
}

export function makeRoot (label: string, spec: RootSpec): string {
  const root = tempRoot(label)
  write(root, 'package.json', { type: 'module', private: true })
  write(root, 'test/scope.json', spec.scope)
  write(root, 'test/build-step.json', { step: spec.step ?? 1 })
  write(root, 'test/required-inputs.json', spec.inputs ?? {})
  fs.mkdirSync(path.join(root, 'test/suites'), { recursive: true })
  for (const [name, code] of Object.entries(spec.suites ?? {})) write(root, `test/suites/${name}`, code)
  for (const [rel, content] of Object.entries(spec.files ?? {})) write(root, rel, content)
  return root
}

// A suite file that provides the given cases. Each body is the source of a
// function taking the case context `c`.
export function suiteSource (cases: Record<string, string>, imports = ''): string {
  const list = Object.entries(cases).map(([id, body]) => `  { id: ${JSON.stringify(id)}, async run (c) { ${body} } }`)
  return `${imports}\nexport default function suite (s) {\n  return [\n${list.join(',\n')}\n  ]\n}\n`
}

export function caseImports (): string {
  return `import { fail, check, DidNotRun, Awaiting } from ${JSON.stringify(repoModule('test/lib/case.ts'))}\n`
}

export function lineOf (r: RunResult, id: string): { outcome: Outcome, reason?: string } | undefined {
  return r.lines.find(l => l.id === id)
}

export function expectOutcome (r: RunResult, id: string, outcome: Outcome, exitCode: number): void {
  const l = lineOf(r, id)
  check(l, `expected a line for ${id}; got:\n${r.output}`)
  check(l.outcome === outcome, `${id}: expected ${outcome}, got ${l.outcome} (${l.reason ?? ''})`)
  check(r.exitCode === exitCode, `expected exit ${exitCode}, got ${r.exitCode}; output:\n${r.output}`)
}
