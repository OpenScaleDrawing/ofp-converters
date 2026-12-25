// The conversions themselves, run apart from the command line in a process whose memory and
// time it limits (`isolated.ts`), so that a file made to exhaust either stops only its own
// conversion. A job is a message, and its answer the message sent back: plain data, never
// an error object, so that nothing the runtime says reaches the person.

import { ConversionRefused, simpledraw } from '../index.ts'
import { InputRefused, decode, readInput, recognise, type Format } from './inputs.ts'
import { fromPackage } from './package.ts'
import { folderPictures } from './pictures.ts'
import { ZipFile, ZipRefused } from './zip.ts'
import type { Job, Answer } from './isolated.ts'

// The input file last read, for the conversion asked for next.
let kept: { bytes: Uint8Array, text: string } | undefined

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
      const zip = new ZipFile(job.zip)
      try {
        return { kind: 'imported', result: fromPackage(zip, job.names) }
      } finally {
        zip.close()
      }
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
