import { test } from 'node:test'

test('a parent whose subtests are all skipped', async t => {
  await t.test('first child', { skip: true }, () => {})
  await t.test('second child', { skip: true }, () => {})
})
