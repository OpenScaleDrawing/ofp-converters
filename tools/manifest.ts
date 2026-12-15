// Writes a fixture root's manifest: the SHA-256 of every file under it.
//
//   node tools/manifest.ts <root> [<root> …]   e.g. simpledraw/samples import
//
// For the root `ofp`, the files are the installed openfloorplan-spec package's
// examples and conformance cases, keyed relative to the package root; the
// manifest is still written under test/fixtures/ofp/.
//
// A manifest is a review-pass file: rewriting one makes its review record stale,
// so the change goes through the step's review pass like any other.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MANIFEST_ROOTS, computeManifest, listFiles, manifestPath, sha256File, type ManifestRoot } from '../test/lib/manifest.ts'
import { inOfpManifest, ofpPackageRoot } from '../test/lib/ofp-package.ts'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const roots = process.argv.slice(2)
if (!roots.length) {
  console.error(`usage: node tools/manifest.ts <root> …, roots: ${MANIFEST_ROOTS.join(', ')}`)
  process.exit(2)
}
for (const r of roots) {
  if (!(MANIFEST_ROOTS as readonly string[]).includes(r)) {
    console.error(`${r}: not a fixture root (roots: ${MANIFEST_ROOTS.join(', ')})`)
    process.exit(2)
  }
  const dir = path.join(repo, 'test/fixtures', r)
  fs.mkdirSync(dir, { recursive: true })
  let m: Record<string, string>
  if (r === 'ofp') {
    const pkg = ofpPackageRoot()
    m = {}
    for (const f of listFiles(pkg).filter(inOfpManifest)) m[f] = sha256File(path.join(pkg, f))
    if (Object.keys(m).length === 0) {
      console.error(`${pkg}: no examples or conformance files found`)
      process.exit(2)
    }
  } else {
    m = computeManifest(dir)
  }
  fs.writeFileSync(path.join(repo, manifestPath(r as ManifestRoot)), JSON.stringify(m, null, 2) + '\n')
  console.log(`${manifestPath(r as ManifestRoot)}: ${Object.keys(m).length} files`)
}
