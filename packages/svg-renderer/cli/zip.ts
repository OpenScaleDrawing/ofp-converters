import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate'

/** What a package may hold, counted from the bytes that come out, never from the sizes the archive declares. */
export const ZIP_LIMITS = {
  planBytes: 50 * 1024 * 1024,
  imageBytes: 10 * 1024 * 1024,
  totalBytes: 200 * 1024 * 1024,
  entries: 1000
} as const

/** The package is not acceptable: it exceeds a limit, is damaged, or lacks `plan.json`. */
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

/** Bytes inflated so far across every pass over one archive. */
export interface Budget { total: number }

/**
 * Inflates the entries of the archive that `wanted` accepts, and no others,
 * counting bytes as they arrive: an entry that goes over its limit, or the
 * archive over its total, is stopped at once. Throws ZipRejected.
 */
export function readEntries (bytes: Uint8Array, wanted: (name: string) => boolean, budget: Budget): Map<string, Uint8Array> {
  const found = new Map<string, Uint8Array>()
  const seen = new Set<string>()
  let failure: string | undefined
  let entries = 0

  const unzip = new Unzip()
  unzip.register(UnzipInflate)
  unzip.register(UnzipPassThrough)
  unzip.onfile = file => {
    if (failure !== undefined) return
    entries++
    if (entries > ZIP_LIMITS.entries) { failure = `the package has more than ${ZIP_LIMITS.entries} entries`; return }
    if (seen.has(file.name)) { failure = `the package has two entries named ${JSON.stringify(file.name)}`; return }
    seen.add(file.name)
    if (!wanted(file.name)) return
    const limit = file.name === PLAN_ENTRY ? ZIP_LIMITS.planBytes : ZIP_LIMITS.imageBytes
    const chunks: Uint8Array[] = []
    let size = 0
    file.ondata = (error, data, final) => {
      if (failure !== undefined) return
      if (error) { failure = `${JSON.stringify(file.name)} could not be read: ${error.message}`; return }
      size += data.length
      budget.total += data.length
      if (size > limit) {
        failure = `${JSON.stringify(file.name)} is larger than ${limit} bytes when inflated`
        file.terminate()
        return
      }
      if (budget.total > ZIP_LIMITS.totalBytes) {
        failure = `the package is larger than ${ZIP_LIMITS.totalBytes} bytes when inflated`
        file.terminate()
        return
      }
      chunks.push(data)
      if (final) found.set(file.name, join(chunks, size))
    }
    file.start()
  }

  try {
    for (let at = 0; at < bytes.length && failure === undefined; at += FEED_BYTES) {
      unzip.push(bytes.subarray(at, at + FEED_BYTES), at + FEED_BYTES >= bytes.length)
    }
  } catch (error) {
    if (failure === undefined) failure = `the package could not be read: ${error instanceof Error ? error.message : String(error)}`
  }
  if (failure !== undefined) throw new ZipRejected(failure)
  return found
}

/** `plan.json` from a package, and the assets `referenced` picks out of what the plan names. */
export function readPackage (bytes: Uint8Array, assetNames: (plan: Uint8Array) => Iterable<string>): { plan: Uint8Array, assets: Map<string, Uint8Array> } {
  const budget: Budget = { total: 0 }
  const first = readEntries(bytes, name => name === PLAN_ENTRY, budget)
  const plan = first.get(PLAN_ENTRY)
  if (plan === undefined) throw new ZipRejected(`the package has no ${PLAN_ENTRY} at its root`)
  const names = new Set(assetNames(plan))
  names.delete(PLAN_ENTRY)
  const assets = names.size === 0 ? new Map<string, Uint8Array>() : readEntries(bytes, name => names.has(name), budget)
  return { plan, assets }
}

function join (chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length }
  return out
}
