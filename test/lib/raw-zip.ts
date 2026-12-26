// A zip writer for tests, which writes what it is told: any name, sizes and checksums that
// are not so, a link, an entry listed twice. It uses Node's own deflate, so an archive it
// makes says nothing of the library the converter uses.

import { crc32, deflateRawSync } from 'node:zlib'

export interface RawEntry {
  name: string
  data: Uint8Array | string
  stored?: boolean
  // Written in place of the truth.
  localName?: string
  crc?: number
  size?: number
  method?: number
  flags?: number
  // A Unix file mode, as an archive made there holds one.
  mode?: number
  // The place in the list of another entry whose data this one lists as its own.
  sameAs?: number
}

export function rawZip (entries: readonly RawEntry[], end: { count?: number, comment?: string, disk?: number, start?: number } = {}): Buffer {
  const out: Buffer[] = []
  const central: Buffer[] = []
  const places: number[] = []
  let at = 0
  const put = (b: Buffer): void => { out.push(b); at += b.length }
  for (const e of entries) {
    const data = typeof e.data === 'string' ? Buffer.from(e.data) : e.data
    const packed = e.stored === true ? Buffer.from(data) : deflateRawSync(data)
    const method = e.method ?? (e.stored === true ? 0 : 8)
    const flags = e.flags ?? 0x800
    const crc = e.crc ?? crc32(data)
    const size = e.size ?? data.length
    const place = e.sameAs !== undefined ? places[e.sameAs] : at
    places.push(place)
    if (e.sameAs === undefined) {
      const name = Buffer.from(e.localName ?? e.name)
      const local = Buffer.alloc(30)
      local.writeUInt32LE(0x04034b50, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(flags, 6)
      local.writeUInt16LE(method, 8)
      local.writeUInt32LE(crc, 14)
      local.writeUInt32LE(packed.length, 18)
      local.writeUInt32LE(size, 22)
      local.writeUInt16LE(name.length, 26)
      put(local)
      put(name)
      put(packed)
    }
    const name = Buffer.from(e.name)
    const listed = Buffer.alloc(46)
    listed.writeUInt32LE(0x02014b50, 0)
    listed.writeUInt16LE(e.mode !== undefined ? 0x314 : 20, 4)
    listed.writeUInt16LE(20, 6)
    listed.writeUInt16LE(flags, 8)
    listed.writeUInt16LE(method, 10)
    listed.writeUInt32LE(crc, 16)
    listed.writeUInt32LE(packed.length, 20)
    listed.writeUInt32LE(size, 24)
    listed.writeUInt16LE(name.length, 28)
    listed.writeUInt32LE(((e.mode ?? 0) << 16) >>> 0, 38)
    listed.writeUInt32LE(place, 42)
    central.push(listed, name)
  }
  const directory = Buffer.concat(central)
  const comment = Buffer.from(end.comment ?? '')
  const last = Buffer.alloc(22)
  last.writeUInt32LE(0x06054b50, 0)
  last.writeUInt16LE(end.disk ?? 0, 4)
  last.writeUInt16LE(end.count ?? entries.length, 8)
  last.writeUInt16LE(end.count ?? entries.length, 10)
  last.writeUInt32LE(directory.length, 12)
  last.writeUInt32LE(end.start ?? at, 16)
  last.writeUInt16LE(comment.length, 20)
  return Buffer.concat([...out, directory, last, comment])
}
