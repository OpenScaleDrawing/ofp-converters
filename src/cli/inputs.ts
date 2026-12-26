// The command line's arguments and its input: what was asked for, the input's
// bytes, and which format they are. Every problem is said in the converter's own
// words, never a parser's or the runtime's, and every value from the command line
// or the file system is escaped before it is printed.

import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { printable, printablePath } from '../simpledraw/report/format.ts'
import { startsAsZip } from './zip.ts'

export const USAGE = 'usage: ofp-convert <input> [--out <path>] [--images <dir>] [--from simpledraw|ofp] [--force] [--help]'

export type Format = 'simpledraw' | 'ofp'

export interface Args {
  input: string
  out?: string
  images?: string
  from?: Format
  force: boolean
  help: boolean
}

// A mistake in how the command was called: exit 2.
export class UsageError extends Error {}

// An input this version does not convert, or cannot read: exit 1.
export class InputRefused extends Error {}

const VALUE_OPTIONS = new Set(['out', 'images', 'from'])
const FLAG_OPTIONS = new Set(['force', 'help'])

const quoted = (s: string): string => `"${printable(s)}"`

export function parseCommandLine (argv: string[]): Args {
  // Tokens, not parseArgs's own checking, so that every message is ours.
  const { tokens } = parseArgs({
    args: argv,
    strict: false,
    allowPositionals: true,
    tokens: true,
    options: {
      out: { type: 'string' },
      images: { type: 'string' },
      from: { type: 'string' },
      force: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    }
  })
  const values: Record<string, string> = {}
  const flags = new Set<string>()
  const positionals: string[] = []
  for (const t of tokens) {
    if (t.kind === 'positional') positionals.push(t.value)
    else if (t.kind === 'option') {
      // A short option written with more after it (`-h=1`, `-hx`) is named whole,
      // not as the parser splits it.
      const arg = argv[t.index]
      if (!arg.startsWith('--') && arg !== t.rawName) throw new UsageError(`unknown option ${quoted(arg)}`)
      const name = t.name
      if (VALUE_OPTIONS.has(name)) {
        if (t.value === undefined || t.value === '') throw new UsageError(`${printable(t.rawName)} needs a value`)
        // `--out --force` is a forgotten value, not a file called "--force"; such a
        // value can still be given as `--out=--force`.
        if (!t.inlineValue && t.value.length > 1 && t.value.startsWith('-')) {
          throw new UsageError(`${printable(t.rawName)} needs a value; to give one that starts with "-", write ${printable(t.rawName)}=<value>`)
        }
        if (name in values) throw new UsageError(`--${name} is given more than once`)
        values[name] = t.value
      } else if (FLAG_OPTIONS.has(name)) {
        if (t.value !== undefined) throw new UsageError(`${printable(t.rawName)} takes no value`)
        flags.add(name)
      } else {
        throw new UsageError(`unknown option ${quoted(t.rawName)}`)
      }
    }
  }
  const help = flags.has('help')
  if (help) return { input: '', force: false, help }
  if (positionals.length === 0) throw new UsageError('no input file given')
  if (positionals.length > 1) throw new UsageError(`one input file at a time; ${positionals.length} were given`)
  const from = values.from
  if (from !== undefined && from !== 'simpledraw' && from !== 'ofp') {
    throw new UsageError(`--from must be "simpledraw" or "ofp", not ${quoted(from)}`)
  }
  return { input: positionals[0], out: values.out, images: values.images, from, force: flags.has('force'), help }
}

// Why the file system would not give us a file, in our words.
export function fileProblem (e: unknown): string {
  const code = (e as NodeJS.ErrnoException | undefined)?.code
  switch (code) {
    case 'ENOENT': return 'does not exist'
    case 'EISDIR': return 'is a folder, not a file'
    case 'EACCES': case 'EPERM': return 'cannot be read: permission denied'
    default: return 'cannot be read'
  }
}

// Runs `read` on an input file, any failure of the file system in our words.
export function reading<T> (file: string, read: () => T): T {
  try {
    if (fs.statSync(file).isDirectory()) throw Object.assign(new Error(), { code: 'EISDIR' })
    return read()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === undefined) throw e
    throw new InputRefused(`the input "${printablePath(file)}" ${fileProblem(e)}`)
  }
}

export const readInput = (file: string): Uint8Array => reading(file, () => fs.readFileSync(file))

export const isZip = (file: string): boolean => /\.zip$/i.test(file) || startsAsZip(file)

export function decode (bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes)
}

// Which format the input is, by its content and never by its name: an OFP file
// has `openfloorplan`; a SimpleDraw drawing is an object with `data` and no
// `openfloorplan`. Anything else is not recognised, and `--from` must say.
export function recognise (text: string): Format | undefined {
  let doc: unknown
  try {
    // The decoder has already dropped a leading byte order mark.
    doc = JSON.parse(text)
  } catch {
    return undefined
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return undefined
  if (Object.hasOwn(doc, 'openfloorplan')) return 'ofp'
  if (Object.hasOwn(doc, 'data')) return 'simpledraw'
  return undefined
}
