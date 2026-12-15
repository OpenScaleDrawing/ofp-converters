// The pinned openfloorplan-spec package: where it is installed, and which of its
// files the `ofp` fixture manifest covers (its examples and conformance cases).

import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function ofpPackageRoot (): string {
  return path.dirname(fileURLToPath(import.meta.resolve('openfloorplan-spec/package.json')))
}

export function ofpSchemaPath (): string {
  return fileURLToPath(import.meta.resolve('openfloorplan-spec/schema'))
}

export const OFP_MANIFEST_DIRS = ['examples/', 'conformance/'] as const

export function inOfpManifest (rel: string): boolean {
  return OFP_MANIFEST_DIRS.some(d => rel.startsWith(d))
}
