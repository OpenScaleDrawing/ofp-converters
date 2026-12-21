// Reading and writing zip archives. An archive read here may come from anyone, so
// nothing in it is trusted: its directory is checked whole before anything is read, its
// names are only compared and never used as paths, nothing is written to disk from here, and
// each entry is read when asked for, counted as it comes out against the limit given, and
// not by the sizes the archive states. A link in an archive is never followed.

import fs from 'node:fs'
import { crc32 } from 'node:zlib'
import { Inflate, zipSync, type Zippable } from 'fflate'

// The archive cannot be used. The message is a clause in the converter's own words, and
// holds no name or value from the archive.
export class ZipRefused extends Error {}

export const MIB = 1024 * 1024
export interface ArchiveLimits { bytes: number, entries: number }
export const PACKAGE_LIMITS: ArchiveLimits = { bytes: 256 * MIB, entries: 1_000 }
export const DOWNLOAD_LIMITS: ArchiveLimits = { bytes: 2048 * MIB, entries: 20_000 }
// The most a package's files may come to when read, or one drawing's in a download with
// its pictures.
export const MAX_READ_BYTES = 200 * MIB

const MAX_DIRECTORY_BYTES = 64 * MIB
// Compressed bytes go to the inflater in small pieces, since it hands over all that one
// piece expands to at once: this many become at most about 17 MB before they are counted.
const PIECE_BYTES = 16 * 1024

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const END_BYTES = 22
const LOCAL_BYTES = 30
const CENTRAL_BYTES = 46
const UNIX = 3
const LINK_MODE = 0xa
const FULL_16 = 0xffff
const FULL_32 = 0xffffffff

interface Entry {
  rawName: Buffer
  readable: boolean
  method: number
  crc: number
  packed: number
  size: number
  at: number
  // Where the next entry, or the directory, starts.
  before: number
}

const DAMAGED = 'it is damaged, or not a zip at all'

// Whether a file starts as a zip does: with an entry, or, when empty, with its end record.
export function startsAsZip (file: string): boolean {
  let fd: number
  try { fd = fs.openSync(file, 'r') } catch { return false }
  try {
    const b = Buffer.alloc(4)
    return fs.readSync(fd, b, 0, 4, 0) === 4 && [LOCAL, END].includes(b.readUInt32LE(0))
  } catch {
    return false
  } finally { fs.closeSync(fd) }
}

// A name as text. Writers that forget to say a name is UTF-8 are common, so one that reads
// as UTF-8 is; any other is read a byte a character.
function nameOf (raw: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
  } catch {
    return raw.toString('latin1')
  }
}

export class ZipFile {
  readonly bytes: number
  // The bytes read out of it so far.
  read = 0
  private readonly fd: number
  private readonly entries: Map<string, Entry>

  // Opens an archive and checks its directory. Throws ZipRefused.
  constructor (file: string, limits: ArchiveLimits) {
    this.fd = fs.openSync(file, 'r')
    try {
      this.bytes = fs.fstatSync(this.fd).size
      if (this.bytes > limits.bytes) throw new ZipRefused(`it is over ${limits.bytes / MIB} MiB, the most this converter reads`)
      this.entries = this.directory(limits)
    } catch (e) {
      this.close()
      throw e
    }
  }

  get names (): string[] { return [...this.entries.keys()] }
  has (name: string): boolean { return this.entries.has(name) }
  close (): void { fs.closeSync(this.fd) }

  // Refuses an archive over limits closer than those it was opened with.
  within (limits: ArchiveLimits): void {
    if (this.bytes > limits.bytes) throw new ZipRefused(`it is over ${limits.bytes / MIB} MiB, the most this converter reads`)
    if (this.entries.size > limits.entries) throw new ZipRefused(`it holds over ${limits.entries} entries, the most this converter reads`)
  }

  private at (position: number, length: number): Buffer {
    const out = Buffer.alloc(length)
    let got = 0
    while (got < length) {
      const n = fs.readSync(this.fd, out, got, length - got, position + got)
      if (n === 0) throw new ZipRefused(DAMAGED)
      got += n
    }
    return out
  }

  private directory (limits: ArchiveLimits): Map<string, Entry> {
    const tailBytes = Math.min(this.bytes, END_BYTES + FULL_16)
    const tail = this.at(this.bytes - tailBytes, tailBytes)
    let end = tailBytes - END_BYTES
    while (end >= 0 && !(tail.readUInt32LE(end) === END && end + END_BYTES + tail.readUInt16LE(end + 20) === tailBytes)) end--
    if (end < 0) throw new ZipRefused(DAMAGED)
    const count = tail.readUInt16LE(end + 10)
    const size = tail.readUInt32LE(end + 12)
    const start = tail.readUInt32LE(end + 16)
    if (count === FULL_16 || size === FULL_32 || start === FULL_32) throw new ZipRefused('it is a zip64 archive, which this converter does not read')
    if (tail.readUInt16LE(end + 4) !== 0 || tail.readUInt16LE(end + 6) !== 0 || tail.readUInt16LE(end + 8) !== count) throw new ZipRefused('it is one part of an archive in several')
    if (start + size > this.bytes - tailBytes + end) throw new ZipRefused(DAMAGED)
    if (count > limits.entries) throw new ZipRefused(`it holds over ${limits.entries} entries, the most this converter reads`)
    if (size > MAX_DIRECTORY_BYTES) throw new ZipRefused(DAMAGED)

    const dir = this.at(start, size)
    const out = new Map<string, Entry>()
    let p = 0
    for (let i = 0; i < count; i++) {
      if (p + CENTRAL_BYTES > size || dir.readUInt32LE(p) !== CENTRAL) throw new ZipRefused(DAMAGED)
      const [nameBytes, extra, comment] = [dir.readUInt16LE(p + 28), dir.readUInt16LE(p + 30), dir.readUInt16LE(p + 32)]
      const next = p + CENTRAL_BYTES + nameBytes + extra + comment
      if (next > size) throw new ZipRefused(DAMAGED)
      const rawName = dir.subarray(p + CENTRAL_BYTES, p + CENTRAL_BYTES + nameBytes)
      const method = dir.readUInt16LE(p + 10)
      const encrypted = (dir.readUInt16LE(p + 8) & 1) === 1
      const link = dir[p + 5] === UNIX && dir.readUInt32LE(p + 38) >>> 28 === LINK_MODE
      const entry: Entry = {
        rawName,
        readable: !encrypted && !link && (method === 0 || method === 8),
        method,
        crc: dir.readUInt32LE(p + 16),
        packed: dir.readUInt32LE(p + 20),
        size: dir.readUInt32LE(p + 24),
        at: dir.readUInt32LE(p + 42),
        before: start
      }
      const name = nameOf(rawName)
      if (out.has(name)) throw new ZipRefused('it holds two entries of one name')
      out.set(name, entry)
      p = next
    }
    if (p !== size) throw new ZipRefused(DAMAGED)
    // No two entries may share bytes: a small archive that lists one of them many times
    // over would unpack to any size.
    const byPlace = [...out.values()].sort((a, b) => a.at - b.at)
    byPlace.forEach((e, i) => {
      if (i + 1 < byPlace.length) e.before = byPlace[i + 1].at
      if (e.at + LOCAL_BYTES + e.rawName.length + e.packed > e.before) throw new ZipRefused(DAMAGED)
    })
    return out
  }

  // An entry's bytes; `too large` once more than `limit` have come out, and `damaged` for
  // one that is not what the directory says, is encrypted, is packed in another way or is
  // a link.
  entry (name: string, limit: number): Uint8Array | 'too large' | 'damaged' {
    const e = this.entries.get(name)
    if (e === undefined || !e.readable) return 'damaged'
    const local = this.at(e.at, LOCAL_BYTES + e.rawName.length)
    const from = e.at + local.length + local.readUInt16LE(28)
    if (local.readUInt32LE(0) !== LOCAL || local.readUInt16LE(26) !== e.rawName.length || !local.subarray(LOCAL_BYTES).equals(e.rawName) || from + e.packed > e.before) return 'damaged'
    const chunks: Uint8Array[] = []
    let size = 0
    let crc = 0
    const take = (chunk: Uint8Array): void => {
      size += chunk.length
      this.read += chunk.length
      if (size > limit) { chunks.length = 0; return }
      crc = crc32(chunk, crc)
      chunks.push(chunk)
    }
    const inflate = e.method === 8 ? new Inflate(take) : undefined
    try {
      let done = 0
      do {
        const piece = this.at(from + done, Math.min(PIECE_BYTES, e.packed - done))
        done += piece.length
        if (inflate === undefined) take(piece)
        else inflate.push(piece, done === e.packed)
        if (size > limit) return 'too large'
      } while (done < e.packed)
    } catch {
      return 'damaged'
    }
    if (size !== e.size || crc !== e.crc) return 'damaged'
    return Buffer.concat(chunks, size)
  }
}

// An archive of these files, in this order. Its one fixed date makes the same files the
// same bytes; pictures, which are packed already, are stored as they are.
export function zipOf (files: readonly { name: string, data: Uint8Array, stored?: boolean }[]): Uint8Array {
  // The date is written as local time, so it is given as local time.
  const mtime = new Date(1980, 0, 1)
  const entries: Zippable = {}
  for (const f of files) entries[f.name] = [f.data, { level: f.stored === true ? 0 : 6 }]
  return zipSync(entries, { mtime })
}
