import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bundleForBrowser, evaluateInBrowserLikeContext } from '../lib/browser.ts'
import { exampleText } from '../lib/examples.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const entry = path.join(root, 'src', 'index.ts')

test('the entry bundles for the browser', async () => {
  const bundle = await bundleForBrowser({ entry })
  assert.doesNotMatch(bundle, /["']node:/)
})

test('the bundle check rejects a node: import', async () => {
  await assert.rejects(bundleForBrowser({ contents: "import fs from 'node:fs'\nexport const f = fs", resolveDir: root }))
})

test('the bundle renders example 01 with no Node globals', async () => {
  const exports = await evaluateInBrowserLikeContext(await bundleForBrowser({ entry }))
  const render = exports.render as (input: string) => { svg?: string }
  assert.equal(typeof render, 'function')
  const result = render(exampleText('01-single-room.json'))
  assert.match(result.svg ?? '', /^<svg /)
})

test('the evaluation check rejects a bundle that reaches for process', async () => {
  await assert.rejects(evaluateInBrowserLikeContext('export const v = process.version'))
})
