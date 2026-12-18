// The shared format stands alone: every file under src/format imports only
// from src/format, so a file copies to or from SimpleDraw with only its import
// specifiers changed. The files copied from SimpleDraw say so in their header.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const formatDir = path.join(root, 'src', 'format')

function filesUnder (dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...filesUnder(full))
    else if (/\.(ts|mts|js|mjs)$/.test(entry.name)) out.push(full)
  }
  return out.sort()
}

/** Every module specifier a source names: static imports and re-exports,
 *  side-effect imports, and dynamic imports (reported as such). */
function specifiers (source: string): string[] {
  const out: string[] = []
  const patterns = [
    /(?:^|[\n;])\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /(?:^|[\n;])\s*import\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]?([^'")]*)/g,
    /\brequire\s*\(\s*['"]?([^'")]*)/g
  ]
  patterns.forEach((re, i) => {
    for (const m of source.matchAll(re)) out.push(i >= 2 ? `dynamic:${m[1]}` : m[1])
  })
  return out
}

const files = filesUnder(formatDir)
const rel = (f: string): string => path.relative(root, f).split(path.sep).join('/')

const COPIED = ['format.ts', 'define.ts', 'geometry.ts', 'cubic.ts', 'transform.ts', 'label-em.ts', 'definitions/compass-rose.ts', 'definitions/furniture.ts', 'definitions/sofa.ts']

test('the specifier reader finds every form of import it must judge', () => {
  const sample = [
    "import { a } from './a.ts'",
    'import type {\n  B,\n  C,\n} from "../b.ts"',
    "export { d } from './d.ts'",
    "import './side-effect.ts'",
    "const e = await import('./e.ts')",
    "export const f = 'not an import'"
  ].join('\n')
  assert.deepEqual(specifiers(sample), ['./a.ts', '../b.ts', './d.ts', './side-effect.ts', 'dynamic:./e.ts'])
})

test('the format holds the files copied from SimpleDraw and its support file', () => {
  const names = files.map(f => path.relative(formatDir, f).split(path.sep).join('/'))
  for (const name of [...COPIED, 'support.ts']) assert.ok(names.includes(name), `${name} is missing from src/format`)
})

test('every file under src/format imports only from src/format, with relative .ts specifiers', () => {
  const problems: string[] = []
  for (const file of files) {
    for (const spec of specifiers(fs.readFileSync(file, 'utf8'))) {
      if (spec.startsWith('dynamic:')) { problems.push(`${rel(file)}: a dynamic import or require (${spec})`); continue }
      if (!spec.startsWith('./') && !spec.startsWith('../')) { problems.push(`${rel(file)}: ${spec} is not a relative specifier`); continue }
      if (!spec.endsWith('.ts')) problems.push(`${rel(file)}: ${spec} does not end in .ts`)
      const target = path.resolve(path.dirname(file), spec)
      const inside = path.relative(formatDir, target)
      if (inside.startsWith('..') || path.isAbsolute(inside)) problems.push(`${rel(file)}: ${spec} leaves src/format`)
      else if (!fs.existsSync(target)) problems.push(`${rel(file)}: ${spec} does not exist`)
    }
  }
  assert.deepEqual(problems, [])
})

test('each file copied from SimpleDraw names its SimpleDraw file and the date taken', () => {
  for (const name of COPIED) {
    const head = fs.readFileSync(path.join(formatDir, name), 'utf8').split('\n')[0]
    assert.match(head, new RegExp(`^// Copied from SimpleDraw src/data/vector-items/${name.replace(/\./g, '\\.')}, taken \\d{4}-\\d{2}-\\d{2}\\.`), name)
  }
})
