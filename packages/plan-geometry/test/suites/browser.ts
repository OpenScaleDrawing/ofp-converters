import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bundleForBrowser, evaluateInBrowserLikeContext } from '../lib/browser.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

test('the entry bundles for the browser', async () => {
  const bundle = await bundleForBrowser({ entry: path.join(root, 'src', 'index.ts') })
  assert.doesNotMatch(bundle, /["']node:/)
})

test('the bundle check rejects a node: import', async () => {
  await assert.rejects(bundleForBrowser({ contents: "import fs from 'node:fs'\nexport const f = fs", resolveDir: root }))
})

test('the bundle runs with no Node globals', async () => {
  const bundle = await bundleForBrowser({ entry: path.join(root, 'src', 'index.ts') })
  const exports = await evaluateInBrowserLikeContext(bundle)
  assert.equal(typeof exports.distance, 'function')
  assert.equal((exports.distance as (a: [number, number], b: [number, number]) => number)([0, 0], [3, 4]), 5)
  const compute = exports.computePlanGeometry as (input: unknown) => { walls: Array<{ status: string }> }
  const r = compute({ walls: [{ id: 'A', start: [0, 0], end: [1, 0], leftWidth: 0.1, rightWidth: 0.1 }] })
  assert.equal(r.walls[0].status, 'polygon')
})

test('the evaluation check rejects a bundle that reaches for process', async () => {
  await assert.rejects(evaluateInBrowserLikeContext('export const v = process.version'))
})
