// The copied fixtures are all there, and every element in them has a kind the
// step table lists.

import fs from 'node:fs'
import path from 'node:path'
import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { ofpKinds, simpledrawKinds, type ClassifiedElement } from '../../src/simpledraw/kinds.ts'
import { SAMPLES_DIR, STAGE2_DIR, loadKindSteps } from '../../tools/scope-from-kinds.ts'

const SAMPLE_COUNT = 38
const STAGE2_COUNT = 37
const two = (n: number) => String(n).padStart(2, '0')

function numbered (root: string, dir: string, suffix: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const f of fs.readdirSync(path.join(root, dir))) {
    if (/^\d\d-/.test(f) && f.endsWith(suffix) && !f.slice(0, -suffix.length).includes('.')) m.set(f.slice(0, 2), f)
  }
  return m
}

export default function suite (s: SuiteContext): Case[] {
  return [
    {
      id: 'fixtures/samples/present',
      run (c) {
        const m = numbered(s.root, SAMPLES_DIR, '.json')
        for (let i = 1; i <= SAMPLE_COUNT; i++) {
          const f = m.get(two(i))
          check(f, `sample ${two(i)} is missing from ${SAMPLES_DIR}`)
          c.readJson(`${SAMPLES_DIR}/${f}`)
          c.count(1)
        }
        check(m.size === SAMPLE_COUNT, `${m.size} samples found, expected ${SAMPLE_COUNT}`)
        check(m.get('38') === '38-l-stair-parts.json', `sample 38 is ${m.get('38')}`)
      }
    },
    {
      id: 'fixtures/stage2/present',
      run (c) {
        const m = numbered(s.root, STAGE2_DIR, '.ofp.json')
        for (let i = 1; i <= STAGE2_COUNT; i++) {
          const f = m.get(two(i))
          check(f, `stage 2 output ${two(i)} is missing from ${STAGE2_DIR}`)
          c.readJson(`${STAGE2_DIR}/${f}`)
          c.count(1)
        }
        check(m.size === STAGE2_COUNT, `${m.size} stage 2 outputs found, expected ${STAGE2_COUNT}`)
      }
    },
    {
      id: 'kinds/classified',
      run (c) {
        const ks = loadKindSteps(s.root)
        const problems: string[] = []
        const look = (file: string, els: ClassifiedElement[], table: Record<string, number>) => {
          for (const e of els) for (const k of e.kinds) if (!(k in table)) problems.push(`${file} ${e.list}[${e.index}] (${e.id ?? 'no id'}): kind "${k}"`)
          c.count(1)
        }
        for (const f of numbered(s.root, SAMPLES_DIR, '.json').values()) look(f, simpledrawKinds(c.readJson(`${SAMPLES_DIR}/${f}`)), ks.simpledraw)
        for (const f of numbered(s.root, STAGE2_DIR, '.ofp.json').values()) look(f, ofpKinds(c.readJson(`${STAGE2_DIR}/${f}`)), ks.ofp)
        if (problems.length) fail(`kinds not in test/kind-steps.json: ${problems.slice(0, 10).join('; ')}`)
      }
    }
  ]
}
