// Writes a fixture root's manifest: the SHA-256 of every file under it.
//
//   node tools/manifest.ts <root> [<root> …]   e.g. simpledraw/samples import
//
// A manifest is a review-pass file: rewriting one makes its review record stale,
// so the change goes through the step's review pass like any other.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MANIFEST_ROOTS, computeManifest, manifestPath, type ManifestRoot } from '../test/lib/manifest.ts'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const roots = process.argv.slice(2)
if (!roots.length) {
  console.error(`usage: node tools/manifest.ts <root> …, roots: ${MANIFEST_ROOTS.join(', ')}`)
  process.exit(2)
}
for (const r of roots) {
  if (!(MANIFEST_ROOTS as readonly string[]).includes(r) || r === 'ofp') {
    console.error(`${r}: not a local fixture root (the ofp manifest is written from the pinned package)`)
    process.exit(2)
  }
  const dir = path.join(repo, 'test/fixtures', r)
  fs.mkdirSync(dir, { recursive: true })
  const m = computeManifest(dir)
  fs.writeFileSync(path.join(repo, manifestPath(r as ManifestRoot)), JSON.stringify(m, null, 2) + '\n')
  console.log(`${manifestPath(r as ManifestRoot)}: ${Object.keys(m).length} files`)
}
