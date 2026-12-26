// Validates the OFP output of every sample and forward fixture whose round trip is
// registered (the files `write-outputs.ts` writes) against another copy of OFP: its schema
// and its own checks, from a folder laid out as OFP's repository is. Run it against
// OFP's latest schema to see whether the converter's pin is behind:
//
//   node tools/validate-against.ts --ofp <folder holding schema/ and scripts/checks-core.mjs>
//
// The folder must resolve `ajv` and `ajv-formats` (inside this repository, `out/` does).
// Prints one line per file that fails, then a count.
//
// Exit codes: 0 every file converted and passed; 1 a file failed, or did not convert;
// 2 did not run (no OFP there, its checks would not load, nothing registered).

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { simpledraw } from '../src/index.ts'
import { plan } from './write-outputs.ts'

interface Core {
  createChecks: (schema: unknown) => { validate: ((doc: unknown) => boolean) & { errors?: { instancePath: string, message?: string }[] | null } }
  referenceIssues: (doc: unknown) => unknown[]
  ringIssues: (doc: unknown) => unknown[]
}

export async function validateAgainst (root: string, ofp: string, log: (line: string) => void): Promise<0 | 1 | 2> {
  const schemaPath = path.join(ofp, 'schema', 'openfloorplan-0.0.1.schema.json')
  const corePath = path.join(ofp, 'scripts', 'checks-core.mjs')
  if (!fs.existsSync(schemaPath) || !fs.existsSync(corePath)) {
    log(`DID NOT RUN  no OFP schema and checks in ${ofp}`)
    return 2
  }
  let core: Core
  let checks: ReturnType<Core['createChecks']>
  try {
    core = await import(pathToFileURL(corePath).href) as Core
    checks = core.createChecks(JSON.parse(fs.readFileSync(schemaPath, 'utf8')))
  } catch (e) {
    log(`DID NOT RUN  the OFP schema and checks in ${ofp} did not load: ${(e as Error)?.message ?? String(e)}`)
    return 2
  }
  const planned = plan(root, path.join(root, 'out'))
  if (planned.length === 0) {
    log('DID NOT RUN  nothing registered')
    return 2
  }
  let failed = 0
  for (const p of planned) {
    let doc: unknown
    try {
      doc = simpledraw.toOfp(fs.readFileSync(p.input, 'utf8'), { sourceName: path.basename(p.input) }).ofp
    } catch (e) {
      failed++
      log(`FAIL  ${p.id}: did not convert: ${(e as Error).message}`)
      continue
    }
    const problems = [
      ...(checks.validate(doc) ? [] : (checks.validate.errors ?? []).map(e => `${e.instancePath} ${e.message ?? ''}`)),
      ...core.referenceIssues(doc).map(i => JSON.stringify(i)),
      ...core.ringIssues(doc).map(i => JSON.stringify(i))
    ]
    if (problems.length > 0) {
      failed++
      log(`FAIL  ${p.id}: ${problems.slice(0, 5).join('; ')}`)
    }
  }
  log(`validated=${planned.length} failed=${failed}`)
  return failed > 0 ? 1 : 0
}

async function main (): Promise<number> {
  let values
  try {
    values = parseArgs({ options: { ofp: { type: 'string' } } }).values
  } catch (e) {
    console.error(`validate-against: ${(e as Error).message}`)
    return 2
  }
  if (values.ofp === undefined) {
    console.error('usage: node tools/validate-against.ts --ofp <folder>')
    return 2
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  return await validateAgainst(root, path.resolve(values.ofp), line => console.log(line))
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main()
