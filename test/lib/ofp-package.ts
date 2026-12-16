// The pinned openfloorplan-spec package: where it is installed, and which of its
// files the `ofp` fixture manifest covers.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DidNotRun } from './case.ts'

export function ofpPackageRoot (): string {
  return path.dirname(fileURLToPath(import.meta.resolve('openfloorplan-spec/package.json')))
}

// The installed schema file. A package from before the `exports` map resolves
// the subpath to a directory, which means the pin is wrong, not that a read failed.
export function ofpSchemaPath (): string {
  const p = fileURLToPath(import.meta.resolve('openfloorplan-spec/schema'))
  let isFile = false
  try { isFile = fs.statSync(p).isFile() } catch { /* reported below */ }
  if (!isFile) throw new DidNotRun(`openfloorplan-spec has no "schema" export that resolves to a file (${p}): is the pin right?`)
  return p
}

// The package's schema and checks are in the manifest as well as its examples and
// conformance cases, so a pin move that changes any of them shows in review. So is
// its package.json, whose `exports` map decides which file each subpath (such as
// `openfloorplan-spec/checks`) resolves to.
export const OFP_MANIFEST_DIRS = ['examples/', 'conformance/', 'schema/', 'scripts/'] as const
export const OFP_MANIFEST_FILES = ['package.json'] as const

export function inOfpManifest (rel: string): boolean {
  return (OFP_MANIFEST_FILES as readonly string[]).includes(rel) || OFP_MANIFEST_DIRS.some(d => rel.startsWith(d))
}
