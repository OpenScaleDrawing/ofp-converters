// The conversions themselves, run apart from the command line in a process whose memory and
// time it limits (`isolated.ts`), so that a file made to exhaust either stops only its own
// conversion. A job is a message, and its answer the message sent back: plain data, never
// an error object, so that nothing the runtime says reaches the person.

import { ConversionRefused, simpledraw } from '../index.ts'
import { MAX_PACKAGE_PICTURES, MAX_PACKAGE_PICTURE_BYTES, MAX_PICTURE_BYTES, pictureType, type PictureSource } from '../simpledraw/sections/images.ts'
import { InputRefused, decode, readInput, recognise, type Format } from './inputs.ts'
import { fromPackage } from './package.ts'
import { IMAGES, MAX_DRAWING_BYTES } from './download.ts'
import { byPictureId, firstPicture, folderPictures } from './pictures.ts'
import { DOWNLOAD_LIMITS, ZipFile, ZipRefused } from './zip.ts'
import type { Job, Answer } from './isolated.ts'

// The input file last read, for the conversion asked for next.
let kept: { bytes: Uint8Array, text: string } | undefined
// The zip last opened, with its pictures by id.
let open: { file: string, zip: ZipFile, pictures: Map<string, string[]> } | undefined

function zipAt (file: string): { zip: ZipFile, pictures: Map<string, string[]> } {
  if (open?.file !== file) {
    open?.zip.close()
    open = undefined
    const zip = new ZipFile(file, DOWNLOAD_LIMITS)
    const pictures = new Map([...byPictureId(zip.names.filter(n => n.startsWith(IMAGES)).map(n => n.slice(IMAGES.length)))].map(([id, names]) => [id, names.map(n => IMAGES + n)]))
    open = { file, zip, pictures }
  }
  return open
}

// Of the pictures a drawing names, those the export will put in its package, and no other:
// a picture it would leave out is not kept while the drawing is converted. The export takes
// them in the order it asks for them, each a PNG, JPEG or WebP within its limit, while they
// fit the package; so a drawing with its pictures is never more than its own bytes and the
// package's.
export function packedOnly (source: PictureSource): PictureSource {
  let total = 0
  let count = 0
  return id => {
    const bytes = source(id)
    if (bytes === undefined || pictureType(bytes) === undefined || bytes.length > MAX_PICTURE_BYTES) return undefined
    if (total + bytes.length > MAX_PACKAGE_PICTURE_BYTES || count === MAX_PACKAGE_PICTURES) return undefined
    total += bytes.length
    count++
    return bytes
  }
}

function perform (job: Job): Answer {
  switch (job.kind) {
    case 'read': {
      const bytes = readInput(job.file)
      const text = decode(bytes)
      kept = { bytes, text }
      const format: Format | undefined = job.from ?? recognise(text)
      return { kind: 'read', format }
    }
    case 'export': {
      if (kept === undefined) throw new Error('nothing read')
      const images = job.images === undefined ? undefined : folderPictures(job.images)
      return exported(() => simpledraw.toOfp(kept!.text, { ...job.names, images }))
    }
    case 'import': {
      if (kept === undefined) throw new Error('nothing read')
      return { kind: 'imported', result: simpledraw.fromOfp(kept.bytes, job.names) }
    }
    case 'package': {
      const zip = new ZipFile(job.zip, DOWNLOAD_LIMITS)
      try {
        return { kind: 'imported', result: fromPackage(zip, job.names) }
      } finally {
        zip.close()
      }
    }
    case 'drawing': {
      const { zip, pictures } = zipAt(job.zip)
      // What each entry read unpacked to, by its name. A name from the archive is never a
      // key of an object.
      const unpacked = new Map<string, number>()
      const entry = (name: string, limit: number): ReturnType<ZipFile['entry']> => {
        const before = zip.read
        const got = zip.entry(name, limit)
        unpacked.set(name, Math.max(unpacked.get(name) ?? 0, zip.read - before))
        return got
      }
      const bytes = entry(job.entry, MAX_DRAWING_BYTES)
      if (typeof bytes === 'string') return { kind: 'entry', problem: bytes, read: [...unpacked] }
      const missing = new Set<string>()
      const source: PictureSource = id => {
        const files = pictures.get(id)
        if (files === undefined) { missing.add(id); return undefined }
        return firstPicture(files, at => {
          const got = entry(at, MAX_PICTURE_BYTES)
          return typeof got === 'string' ? undefined : got
        })
      }
      const answer = exported(() => simpledraw.toOfp(decode(bytes), { ...job.names, images: packedOnly(source) }))
      return { ...answer, ...(answer.kind === 'exported' ? { missing: [...missing].sort() } : {}), read: [...unpacked] }
    }
  }
}

function exported (convert: () => ReturnType<typeof simpledraw.toOfp>): Answer {
  try {
    const r = convert()
    return { kind: 'exported', bytes: r.bytes, assets: r.assets, report: r.report, reportText: r.reportText }
  } catch (e) {
    if (e instanceof ConversionRefused) return { kind: 'refused', message: e.message, report: e.report }
    throw e
  }
}

function answer (job: Job): Answer {
  try {
    return perform(job)
  } catch (e) {
    if (e instanceof InputRefused) return { kind: 'input-refused', message: e.message }
    if (e instanceof ZipRefused) return { kind: 'zip-refused', message: e.message }
    return { kind: 'stopped', why: 'internal' }
  }
}

if (process.send !== undefined) {
  process.on('message', (job: Job) => { process.send!(answer(job)) })
  // The command line has gone: so has the reason to be here.
  process.on('disconnect', () => { process.exit(0) })
}
