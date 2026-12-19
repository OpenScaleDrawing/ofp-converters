import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate'
import { OVER_SIZE } from './assets.ts'

/** What a package may hold, counted from the bytes that come out, never from the sizes the archive declares. */
export const ZIP_LIMITS = {
  /** The archive itself, checked before it is read. */
  archiveBytes: 256 * 1024 * 1024,
  planBytes: 50 * 1024 * 1024,
  imageBytes: 10 * 1024 * 1024,
  /** `plan.json` and the images read, together. */
  totalBytes: 200 * 1024 * 1024,
  entries: 1000
} as const

/** The package is not acceptable: it is damaged, has too many entries, or its `plan.json` is missing or over its limit. */
export class ZipRejected extends Error {}

export const PLAN_ENTRY = 'plan.json'

// Compressed bytes are fed in small pieces because the inflater hands over
// everything one piece expands to at once: 16 KiB cannot become more than
// about 17 MB before the count sees it.
const FEED_BYTES = 16 * 1024

/** True when the bytes begin like a ZIP archive (a local file header, or an empty archive's end record). */
export function looksLikeZip (bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6))
}

/** Bytes kept so far from one archive. */
export interface Budget { total: number }

export interface Pass {
  /** Entries read whole. */
  found: Map<string, Uint8Array>
  /** Entries stopped part way, and why. */
  failed: Map<string, string>
  /** Why the archive itself could not be read on, if it could not. */
  broken?: string
}

/**
 * One pass over the archive, inflating the entries `wanted` accepts and no
 * others, counting bytes as they arrive. An entry over its limit, or that
 * would take the kept bytes past the total, is stopped at once and listed
 * as failed, and the pass goes on; so is one that does not inflate. Too
 * many entries, a repeated name, or an archive that cannot be parsed ends
 * the pass as broken.
 */
export function readEntries (bytes: Uint8Array, wanted: (name: string) => boolean, budget: Budget): Pass {
  const pass: Pass = { found: new Map(), failed: new Map() }
  const seen = new Set<string>()
  let entries = 0

  const unzip = new Unzip()
  unzip.register(UnzipInflate)
  unzip.register(UnzipPassThrough)
  unzip.onfile = file => {
    if (pass.broken !== undefined) return
    entries++
    if (entries > ZIP_LIMITS.entries) { pass.broken = `the package has more than ${ZIP_LIMITS.entries} entries`; return }
    if (seen.has(file.name)) { pass.broken = `the package has two entries named ${JSON.stringify(file.name)}`; return }
    seen.add(file.name)
    if (!wanted(file.name)) return
    const limit = file.name === PLAN_ENTRY ? ZIP_LIMITS.planBytes : ZIP_LIMITS.imageBytes
    const chunks: Uint8Array[] = []
    let size = 0
    let stopped = false
    const stop = (reason: string): void => {
      stopped = true
      pass.failed.set(file.name, reason)
      try { file.terminate() } catch { /* already ended */ }
    }
    file.ondata = (error, data, final) => {
      if (stopped || pass.broken !== undefined) return
      if (error) { stop(`it could not be inflated: ${error.message}`); return }
      size += data.length
      if (size > limit) { stop(file.name === PLAN_ENTRY ? `it is larger than ${limit} bytes when inflated` : OVER_SIZE); return }
      if (budget.total + size > ZIP_LIMITS.totalBytes) { stop(`the package's contents read together would be over the ${ZIP_LIMITS.totalBytes / 1024 / 1024} MB limit`); return }
      chunks.push(data)
      if (final) {
        budget.total += size
        pass.found.set(file.name, join(chunks, size))
      }
    }
    file.start()
  }

  try {
    for (let at = 0; at < bytes.length && pass.broken === undefined; at += FEED_BYTES) {
      unzip.push(bytes.subarray(at, at + FEED_BYTES), at + FEED_BYTES >= bytes.length)
    }
  } catch (error) {
    if (pass.broken === undefined) pass.broken = `the package could not be read: ${error instanceof Error ? error.message : String(error)}`
  }
  return pass
}

export interface Package {
  plan: Uint8Array
  /** The named assets read, by entry name. */
  assets: Map<string, Uint8Array>
  /** Named assets in the package that were not read, and why. */
  failed: Map<string, string>
}

/**
 * `plan.json` from a package, and the entries named by `assetNames(plan)`.
 * Throws ZipRejected when the archive cannot be read, has too many entries,
 * or its `plan.json` is missing, over its limit or damaged. An asset that is
 * over a limit or damaged is listed in `failed` instead.
 */
export function readPackage (bytes: Uint8Array, assetNames: (plan: Uint8Array) => Iterable<string>): Package {
  const budget: Budget = { total: 0 }
  const first = readEntries(bytes, name => name === PLAN_ENTRY, budget)
  if (first.broken !== undefined) throw new ZipRejected(first.broken)
  const planFailure = first.failed.get(PLAN_ENTRY)
  if (planFailure !== undefined) throw new ZipRejected(`${JSON.stringify(PLAN_ENTRY)}: ${planFailure}`)
  const plan = first.found.get(PLAN_ENTRY)
  if (plan === undefined) throw new ZipRejected(`the package has no ${PLAN_ENTRY} at its root`)

  const names = new Set(assetNames(plan))
  names.delete(PLAN_ENTRY)
  if (names.size === 0) return { plan, assets: new Map(), failed: new Map() }
  // The parser finds the next entry past one that was stopped, even when an
  // entry's sizes come only after its data, so one pass reads them all.
  const pass = readEntries(bytes, name => names.has(name), budget)
  if (pass.broken !== undefined) throw new ZipRejected(pass.broken)
  const assets = pass.found
  const failed = pass.failed
  return { plan, assets, failed }
}

function join (chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length }
  return out
}
