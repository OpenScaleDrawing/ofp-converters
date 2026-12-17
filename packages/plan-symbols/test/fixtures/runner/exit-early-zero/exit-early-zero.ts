import { test } from 'node:test'

test('exits the process with code 0 after an await', async () => {
  await new Promise(resolve => setTimeout(resolve, 10))
  process.exit(0)
})
