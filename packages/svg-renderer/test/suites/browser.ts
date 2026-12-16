import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bundleForBrowser, evaluateInBrowserLikeContext } from '../lib/browser.ts'
import { exampleText } from '../lib/examples.ts'
import { goldenCases, GOLDEN_DIR } from '../lib/goldens.ts'
import fs from 'node:fs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const entry = path.join(root, 'src', 'index.ts')

test('the entry bundles for the browser', async () => {
  const bundle = await bundleForBrowser({ entry })
  assert.doesNotMatch(bundle, /["']node:/)
})

test('the bundle check rejects a node: import', async () => {
  await assert.rejects(bundleForBrowser({ contents: "import fs from 'node:fs'\nexport const f = fs", resolveDir: root }))
})

test('the bundle renders example 01 with no Node globals, equal to its golden file', async () => {
  const exports = await evaluateInBrowserLikeContext(await bundleForBrowser({ entry }))
  const render = exports.render as (input: string) => { svg?: string }
  assert.equal(typeof render, 'function')
  const result = render(exampleText('01-single-room.json'))
  assert.match(result.svg ?? '', /^<svg /)
  const golden = goldenCases().find(c => c.file === '01-single-room.view-proposed.symbols-on.svg')
  assert.ok(golden)
  assert.equal(`${result.svg ?? ''}\n`, fs.readFileSync(path.join(GOLDEN_DIR, golden.file), 'utf8'))
})

test('the evaluation check rejects a bundle that reaches for process', async () => {
  await assert.rejects(evaluateInBrowserLikeContext('export const v = process.version'))
})
