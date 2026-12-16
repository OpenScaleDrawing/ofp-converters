import { test } from 'node:test'

test('passes', () => {})
test('has a passing subtest', async t => {
  await t.test('child passes', () => {})
})
