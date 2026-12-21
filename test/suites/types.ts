// The generated OFP types: current with the pinned schema, and not collapsed.
// A generator upgrade or a schema change that loses the element types' named
// properties fails here, loudly, rather than leaving every property `unknown`.

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DidNotRun, check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { TYPES_PATH, generateSchemaTypes } from '../../tools/gen-types.ts'

const NAMED = ['Wall', 'Opening', 'Item', 'Label', 'Dimension', 'Stair']

// The lines of a top-level `export type <name> = …;` or `export interface <name> {…}`.
function bodyOf (text: string, name: string): string[] | undefined {
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.startsWith(`export type ${name} = `) || l.startsWith(`export interface ${name} `))
  if (start < 0) return undefined
  const end = lines.findIndex((l, i) => i > start && /^(export |\/\*\*|\/\/)/.test(l))
  return lines.slice(start + 1, end < 0 ? undefined : end)
}

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'types/current',
      async run (c) {
        const committed = c.readText(TYPES_PATH)
        const fresh = await generateSchemaTypes()
        if (committed !== fresh) {
          const a = committed.split('\n')
          const b = fresh.split('\n')
          const i = a.findIndex((l, n) => l !== b[n])
          fail(`${TYPES_PATH} is not what npm run gen:types writes from the pinned schema (first difference at line ${i + 1}); run it and review the change`)
        }
      }
    },
    {
      id: 'types/named-properties',
      run (c) {
        const text = c.readText(TYPES_PATH)
        check(text.split('\n').includes('export type Tags = string[];'), `${TYPES_PATH} has no line "export type Tags = string[];"`)
        const problems: string[] = []
        for (const name of NAMED) {
          const body = bodyOf(text, name)
          if (!body) { problems.push(`${name} is not declared`); continue }
          // A property line at the type's own depth: two spaces, a name, then ":" or "?:".
          if (!body.some(l => /^ {2}[A-Za-z_$][\w$]*\??: /.test(l))) problems.push(`${name} has no named property`)
        }
        if (problems.length) fail(problems.join('; '))
      }
    },
    {
      // The library's source compiles with the browser's types alone, so nothing it
      // reaches uses Node. `npm run typecheck` does the same; the gate runs only checks.
      id: 'types/browser',
      run (c) {
        const tsc = fileURLToPath(import.meta.resolve('typescript/lib/tsc.js'))
        const config = path.join(c.root, 'tsconfig.browser.json')
        // Checked and listed in one go; the files are listed whether or not it compiles.
        const t = spawnSync(process.execPath, [tsc, '-p', config, '--listFiles', '--pretty', 'false'], { cwd: c.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        if (t.error || t.status === null) throw new DidNotRun(`tsc did not finish: ${t.error?.message ?? String(t.signal)}`)
        const lines = t.stdout.split('\n').map(l => l.trim().replaceAll('\\', '/')).filter(Boolean)
        const listed = lines.filter(l => /^([A-Za-z]:)?\/.*\.ts$/.test(l))
        const files = listed.filter(f => /\/src\//.test(f) && !f.includes('/node_modules/'))
        if (files.length === 0) throw new DidNotRun(`tsc lists no source files for ${path.basename(config)}: ${t.stdout.slice(0, 500)}${t.stderr}`)
        check(t.status === 0, `tsc -p ${path.basename(config)}: ${lines.filter(l => !listed.includes(l)).join('; ')}`)
        c.count(files.length)
      }
    }
  ]
}
