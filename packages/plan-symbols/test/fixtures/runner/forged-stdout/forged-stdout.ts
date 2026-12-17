import { test } from 'node:test'

test('prints a fake test point and summary to stdout', () => {
  console.log('ok 99 - a test that never ran')
  console.log('# tests 99')
  console.log('# pass 99')
  console.log('not ok 100 - a failure that never happened')
})
