// The converter as a browser runs it: the SHA-256 it uses in place of Node's.

import crypto from 'node:crypto'
import { fail, type Case, type SuiteContext } from '../lib/case.ts'
import { sha256Base64url, sha256Bytes, sha256Hex } from '../../src/util/sha256.ts'

// A small seeded generator, so the random inputs are the same on every run.
function seeded (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A random string mixing ASCII, other BMP characters, characters outside the BMP
// (surrogate pairs) and lone surrogates of both halves.
function randomString (next: () => number): string {
  const len = Math.floor(next() * 120)
  let s = ''
  for (let i = 0; i < len; i++) {
    const r = next()
    if (r < 0.4) s += String.fromCharCode(32 + Math.floor(next() * 95))
    else if (r < 0.6) s += String.fromCharCode(0x80 + Math.floor(next() * (0xd800 - 0x80)))
    else if (r < 0.75) s += String.fromCodePoint(0x10000 + Math.floor(next() * 0xfffff))
    else if (r < 0.85) s += String.fromCharCode(0xd800 + Math.floor(next() * 0x400))
    else if (r < 0.95) s += String.fromCharCode(0xdc00 + Math.floor(next() * 0x400))
    else s += String.fromCharCode(Math.floor(next() * 32))
  }
  return s
}

// FIPS 180-4's examples (as published with the standard), and the million a's.
const FIPS: [string, string][] = [
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['a'.repeat(1000000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0']
]

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'util/sha256-node-parity',
      run (c) {
        const problems: string[] = []
        const compare = (what: string, data: string | Uint8Array): void => {
          const hex = crypto.createHash('sha256').update(data).digest('hex')
          const b64 = crypto.createHash('sha256').update(data).digest('base64url')
          const ours = sha256Hex(data)
          if (ours !== hex) problems.push(`${what}: hex ${ours}, node:crypto ${hex}`)
          const ours64 = sha256Base64url(data)
          if (ours64 !== b64) problems.push(`${what}: base64url ${ours64}, node:crypto ${b64}`)
          if (Buffer.from(sha256Bytes(data)).toString('hex') !== hex) problems.push(`${what}: bytes differ`)
          c.count(1)
        }
        for (const [msg, want] of FIPS) {
          if (sha256Hex(msg) !== want) problems.push(`FIPS ${msg.slice(0, 12)}… (${msg.length}): ${sha256Hex(msg)}`)
          compare(`FIPS (${msg.length})`, msg)
        }
        const next = seeded(0x5eed)
        for (let n = 0; n <= 200; n++) {
          const bytes = new Uint8Array(n)
          for (let i = 0; i < n; i++) bytes[i] = Math.floor(next() * 256)
          compare(`${n} bytes`, bytes)
          compare(`${n} ASCII characters`, 'x'.repeat(n))
        }
        for (let i = 0; i < 5000; i++) compare(`random string ${i}`, randomString(next))
        if (problems.length) fail(`${problems.length} differences: ${problems.slice(0, 10).join(' | ')}`)
      }
    }
  ]
}
