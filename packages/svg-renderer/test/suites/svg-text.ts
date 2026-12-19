// The writer's character cleaning: what XML cannot carry becomes U+FFFD, and
// is counted so it can be reported; everything else passes unchanged.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanXmlText, escapeXml } from '../../src/svg.ts'

test('C0 controls other than tab, newline and carriage return become U+FFFD', () => {
  assert.deepEqual(cleanXmlText('a\u0000b\u0007c\u001Fd'), { text: 'a�b�c�d', replaced: 3 })
  assert.deepEqual(cleanXmlText('a\tb\nc\rd'), { text: 'a\tb\nc\rd', replaced: 0 })
})

test('U+FFFE and U+FFFF become U+FFFD', () => {
  assert.deepEqual(cleanXmlText('￾￿'), { text: '��', replaced: 2 })
})

test('lone surrogates become U+FFFD; a surrogate pair is kept', () => {
  assert.deepEqual(cleanXmlText('x\uD800y\uDC00z'), { text: 'x�y�z', replaced: 2 })
  assert.deepEqual(cleanXmlText('😀'), { text: '😀', replaced: 0 })
  assert.deepEqual(cleanXmlText('\uDE00\uD83D'), { text: '��', replaced: 2 })
})

test('markup and quotes are escaped after cleaning', () => {
  assert.equal(escapeXml('<script>"a" & \'b\'\u0001</script>'), '&lt;script&gt;&quot;a&quot; &amp; &apos;b&apos;�&lt;/script&gt;')
})
