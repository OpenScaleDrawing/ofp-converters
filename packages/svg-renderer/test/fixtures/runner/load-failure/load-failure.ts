import { test } from 'node:test'

throw new Error('this suite fails while loading')

test('never declared', () => {})
