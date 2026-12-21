// Fixture manifests: test/fixtures/<root>/manifest.json holds the SHA-256 of
// every file under that root (the manifest itself excluded), so an edited input
// is caught by `npm test` and makes the manifest's review record stale.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Awaiting, CheckFailed, DidNotRun } from './case.ts'
import type { RequiredInputs } from './registry.ts'

export const MANIFEST_ROOTS = ['simpledraw/samples', 'simpledraw/forward', 'import', 'stage2', 'llm', 'ofp', 'packages'] as const
export type ManifestRoot = typeof MANIFEST_ROOTS[number]

export function manifestPath (root: ManifestRoot): string {
  return `test/fixtures/${root}/manifest.json`
}

export function sha256 (bytes: Buffer | string): string {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

export function sha256File (abs: string): string {
  return sha256(fs.readFileSync(abs))
}

// Every file under dir, as forward-slash paths relative to it.
export function listFiles (dir: string): string[] {
  const out: string[] = []
  const walk = (rel: string) => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name
      if (d.isDirectory()) walk(r)
      else out.push(r)
    }
  }
  walk('')
  return out.sort()
}

export function computeManifest (dir: string, exclude: string[] = ['manifest.json']): Record<string, string> {
  const m: Record<string, string> = {}
  for (const f of listFiles(dir)) if (!exclude.includes(f)) m[f] = sha256File(path.join(dir, f))
  return m
}

// Checks one manifest. `dataDir` is where the files live (for `ofp`, the pinned
// package's root); the manifest itself always lives under test/fixtures/<root>/.
// A file set that differs, or a missing manifest, did not run; a hash mismatch
// fails; an external input that is listed in required-inputs.json and absent
// makes the check awaiting, after everything present has been checked.
export function checkManifest (
  repoRoot: string,
  root: ManifestRoot,
  inputs: RequiredInputs,
  dataDir: string = path.join(repoRoot, 'test/fixtures', root),
  only?: (rel: string) => boolean
): number {
  const mPath = path.join(repoRoot, manifestPath(root))
  let manifest: Record<string, string>
  try {
    manifest = JSON.parse(fs.readFileSync(mPath, 'utf8'))
  } catch (e) {
    throw new DidNotRun(`cannot read ${manifestPath(root)}: ${(e as Error).message}`)
  }
  if (!fs.existsSync(dataDir)) throw new DidNotRun(`the folder ${path.relative(repoRoot, dataDir)} does not exist`)

  // External inputs under this root, relative to it.
  const prefix = `test/fixtures/${root}/`
  const external = new Map<string, string>()
  for (const [id, input] of Object.entries(inputs)) {
    if (input.path.startsWith(prefix)) external.set(input.path.slice(prefix.length), id)
  }
  const absent = [...external.entries()].filter(([rel]) => !fs.existsSync(path.join(dataDir, rel)))
  const absentRel = new Set(absent.map(([rel]) => rel))

  const exclude = dataDir === path.dirname(mPath) ? ['manifest.json'] : []
  let present = listFiles(dataDir).filter(f => !exclude.includes(f))
  if (only) present = present.filter(only)
  const listed = Object.keys(manifest).filter(f => !absentRel.has(f)).sort()
  const presentSet = new Set(present)
  const listedSet = new Set(listed)
  const extra = present.filter(f => !listedSet.has(f))
  const gone = listed.filter(f => !presentSet.has(f))
  if (extra.length || gone.length) {
    const parts = []
    if (extra.length) parts.push(`not in the manifest: ${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ` and ${extra.length - 5} more` : ''}`)
    if (gone.length) parts.push(`in the manifest but missing: ${gone.slice(0, 5).join(', ')}${gone.length > 5 ? ` and ${gone.length - 5} more` : ''}`)
    throw new DidNotRun(`${manifestPath(root)} and its folder differ (${parts.join('; ')})`)
  }
  const mismatched = present.filter(f => sha256File(path.join(dataDir, f)) !== manifest[f])
  if (mismatched.length) {
    throw new CheckFailed(`hash differs from ${manifestPath(root)}: ${mismatched.join(', ')}`)
  }
  if (absent.length) {
    throw new Awaiting(`external input absent: ${absent.map(([, id]) => id).join(', ')} (${present.length} present files match)`, absent.map(([, id]) => id))
  }
  return present.length
}
