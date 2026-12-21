// OFP packages: a zip with the OFP file as `plan.json` at its root and its pictures under
// `assets`. A SimpleDraw file holds no picture, so reading one reads `plan.json`, and a
// picture only to tell whether it is still the one the export put there.

import { simpledraw, type Asset } from '../index.ts'
import { MAX_PICTURE_BYTES, MAX_PLAN_BYTES } from '../simpledraw/sections/images.ts'
import { MAX_READ_BYTES, MIB, PACKAGE_LIMITS, ZipRefused, zipOf, type ZipFile } from './zip.ts'

export const PLAN = 'plan.json'

// The bytes of an export's output: a package where it has pictures, else the OFP file.
export function outputBytes (r: { bytes: Uint8Array, assets: readonly Asset[] }): Uint8Array {
  if (r.assets.length === 0) return r.bytes
  return zipOf([{ name: PLAN, data: r.bytes }, ...r.assets.map(a => ({ ...a, stored: true }))])
}

// Imports a package. Throws ZipRefused for one over its limits, or whose `plan.json` cannot
// be read.
export function fromPackage (zip: ZipFile, names: { sourceName: string, outputName: string }): ReturnType<typeof simpledraw.fromOfp> {
  zip.within(PACKAGE_LIMITS)
  const plan = zip.entry(PLAN, MAX_PLAN_BYTES)
  if (plan === 'too large') throw new ZipRefused(`its ${PLAN} is over ${MAX_PLAN_BYTES / MIB} MiB, the most this converter reads`)
  if (plan === 'damaged') throw new ZipRefused(`its ${PLAN} is damaged`)
  return simpledraw.fromOfp(plan, {
    ...names,
    assets: name => {
      if (!zip.has(name)) return undefined
      const left = MAX_READ_BYTES - zip.read
      const got = zip.entry(name, Math.min(MAX_PICTURE_BYTES, left))
      if (got === 'too large' && left < MAX_PICTURE_BYTES) throw new ZipRefused(`its files come to over ${MAX_READ_BYTES / MIB} MiB, the most this converter reads`)
      return typeof got === 'string' ? 'unread' : got
    }
  })
}

