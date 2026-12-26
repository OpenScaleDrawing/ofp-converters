// The export, SimpleDraw to OFP. The file is read as the app loads it; core is
// written by the forward rules; the residue is what the import path, run on that
// core, does not give back; and before anything is returned, the serialised bytes
// are read back through the real import and must give the original exactly, with
// nothing noted on the way (the write-time check). See DESIGN-NOTES.md, "The file
// level" and "The write-time check".

import { ELEMENT_DEFS, checkOfp, isClean } from '../ofp/checks.ts'
import { elementsById } from '../ofp/elements.ts'
import { inSchemaOrder } from '../ofp/key-order.ts'
import { READ_AS_VERSION } from '../ofp/defaults.ts'
import { ApplyError, firstDifference, type Entries } from '../util/diff.ts'
import { sha256Hex } from '../util/hash.ts'
import { CanonicalError, canonicalJson } from '../util/jcs.ts'
import { NotJsonError, clone, isJsonObject, type Json, type JsonObject } from '../util/json.ts'
import { notFinite, parsePointer } from '../util/pointer.ts'
import { carriesElementResidue, fileResidue } from './file-residue.ts'
import { hasForm, prefixOf } from './import/ids.ts'
import { importOfp } from './import/index.ts'
import { notesProblems } from './import/notes.ts'
import { readOfp } from './import/read.ts'
import { SAME_POINT } from './import/repair.ts'
import { attachmentTargetOf, readsOf, rebuild, rebuildElements, type RebuildNotes } from './import/rebuild.ts'
import { coreHeadAboveWall, openingContext, openingDefault, rebuiltOpeningListed } from './sections/openings.ts'
import { itemContext, itemDefault } from './sections/items.ts'
import { MAX_PACKAGE_PICTURES, MAX_PACKAGE_PICTURE_BYTES, MAX_PICTURE_BYTES, MAX_PLAN_BYTES, imageHasCoreForm, imageIdOf, isImage, isStoreId, pictureType, type Picture, type PictureSource } from './sections/images.ts'
import { heightDrifts, stairDefault } from './sections/stairs.ts'
import { bestEffortHeld, convertedOnly } from './best-effort.ts'
import { fingerprint, type ElementKind } from './fingerprint.ts'
import { forward, type Forward } from './forward.ts'
import { MAX_ELEMENTS, elementCount, overlargeKey } from './limits.ts'
import { isEmpty, residueEntries, type ById } from './residue.ts'
import { unconvertedSimpleDrawKinds } from './kinds.ts'
import { ARRAY_OF_TYPE, ELEMENT_ARRAYS, IdRefusedError, LoadRefusedError, RefusedError, SizeRefusedError, TypeRefusedError, ValueRefusedError, loadSimpleDraw, parseSimpleDraw, type Removed, type Repair } from './load.ts'
import { canvasFromView, forwardHeader, headerColours, headerEntries, headerListed, rebuildHeader } from './sections/envelope.ts'
import { ReportError, elementEntries, exportReport, fileLevelEntries, refusedExportReport, type ExportRefusal, type Listed } from './report/build.ts'
import { HEADER_ID } from './report/kinds-export.ts'
import type { Declaration, EntryFacts } from './report/declarations.ts'
import { formatReport, printable, type Report } from './report/format.ts'

// A file holding an element this converter cannot convert (kinds.ts).
export class NotConvertedError extends RefusedError {
  readonly kinds: string[]
  constructor (kinds: string[]) {
    super('this file holds an element this converter cannot convert', [`cannot convert: ${kinds.join(', ')}`])
    this.kinds = kinds
  }
}

// The file written does not read back as the original: a converter bug. Nothing
// is returned, so nothing can be written.
export class WriteCheckError extends Error {
  readonly pointer: string | undefined
  constructor (message: string, pointer?: string) {
    super(message)
    this.pointer = pointer
  }
}

// Why a file was refused, for a caller that acts on the reason without reading
// the report's wording: SimpleDraw would not load it, it is too large, its ids,
// element types or values cannot be carried, or it holds an element this converter
// cannot convert.
export type RefusalCause = 'load' | 'size' | 'ids' | 'types' | 'values' | 'not-converted'

// A SimpleDraw file the export did not convert. Nothing is written; the report
// says why. The message is escaped as the report's text is, since it can hold the
// file's values. `kind` says which: a file the converter refuses (with its
// `cause`), a file written that failed the write-time check, or something found
// that the report has no line for; the last two are converter bugs.
export class ConversionRefused extends Error {
  readonly report: Report
  readonly reportText: string
  readonly kind: ExportRefusal['kind']
  readonly cause?: RefusalCause
  constructor (message: string, report: Report, kind: ExportRefusal['kind'], cause?: RefusalCause) {
    super(printable(message))
    this.report = report
    this.reportText = formatReport(report)
    this.kind = kind
    if (cause !== undefined) this.cause = cause
  }
}

// The cause of a refusal, by the error that refused the file.
function causeOf (e: RefusedError): RefusalCause | undefined {
  if (e instanceof NotConvertedError) return 'not-converted'
  if (e instanceof LoadRefusedError) return 'load'
  if (e instanceof SizeRefusedError) return 'size'
  if (e instanceof IdRefusedError) return 'ids'
  if (e instanceof TypeRefusedError) return 'types'
  if (e instanceof ValueRefusedError) return 'values'
  return undefined
}

// What the report calls the input and the output, which has another name when it is a
// package.
export interface OutputNames { input: string, output: string, packageOutput?: string }

export interface ExportOptions {
  // Test only: changes the OFP document after it is complete and before it is
  // serialised, so a test can show the write-time check stops a faulty file.
  fault?: (doc: JsonObject) => void
  // Test only: the declarations the report's cross-check reads, so a test can
  // withdraw one and see the catch-all fill.
  declarations?: readonly Declaration[]
  // The input's and output's names, for the report's first line.
  names?: OutputNames
  // Test only: the stair-pattern tolerance every rebuild uses, so a test can show
  // what the residue absorbs when it is 0.
  stairPattern?: number
  // Convert the kinds this converter converts and keep every other element whole for
  // SimpleDraw, rather than refuse a file holding one it cannot convert.
  // Off by default. See DESIGN-NOTES.md, "Best-effort export".
  bestEffort?: boolean
  // The pictures of the drawing's images. Each given goes in the package; an image whose
  // picture is not given links to SimpleDraw's store.
  images?: PictureSource
}

export interface ExportResult {
  ofp: JsonObject
  bytes: Uint8Array
  // The package's pictures, in the order of their names, each at `assets/<name>`; none when
  // the output is a file alone.
  pictures: Picture[]
  // The SHA-256 of the bytes the write-time check read back.
  checkedSha256: string
  // What the load removes, which the OFP file does not hold.
  removed: Removed[]
  attachmentsRemoved: string[]
  // What the load changed silently, which the forward rules read.
  repairs: Repair[]
  report: Report
  reportText: string
}

// The data arrays whose rebuilt order differs from the original's, each with the
// original's ids.
function orderOf (rebuilt: JsonObject, target: JsonObject): Record<string, Json> {
  const out: Record<string, Json> = {}
  const r = rebuilt.data as JsonObject
  const t = target.data as JsonObject
  for (const list of ELEMENT_ARRAYS) {
    const want = Array.isArray(t[list]) ? (t[list] as JsonObject[]).map(el => el.id as string) : []
    const got = Array.isArray(r[list]) ? (r[list] as JsonObject[]).map(el => el.id) : []
    if (want.length > 0 && want.some((id, i) => id !== got[i])) out[list] = want
  }
  return out
}

function canonical (v: Json, what: string): string {
  try {
    return canonicalJson(v)
  } catch (e) {
    if (e instanceof CanonicalError) throw new WriteCheckError(`${what} cannot be compared: ${e.message}`)
    throw e
  }
}

// An import of a file the export wrote must note nothing: whatever it ignored,
// dropped or repaired is something the file holds and SimpleDraw would not get
// back, even when the rebuild still equals the original.
function checkNotes (notes: RebuildNotes, what: string, order: string[] = []): void {
  const problems = notesProblems(notes, { order })
  if (problems.length > 0) throw new WriteCheckError(`${what} noted what it could not use: ${problems.join('; ')}`)
}

// Reads `bytes` back through the import and compares the result with `target`. `order` lists
// the elements the export reported as drawn in another order, and `unmarked` the openings
// that are read back as another tool's, whose report lines are expected. Returns the SHA-256
// of the bytes read.
function writeTimeCheck (bytes: Uint8Array, target: JsonObject, stairPattern: number | undefined, order: string[], unmarked: readonly string[]): string {
  const checked = sha256Hex(bytes)
  const back = importOfp(bytes, { stairPattern })
  if (!back.ok) throw new WriteCheckError(`the file written does not import: ${back.reason}`)
  checkNotes({ ...back.notes, lines: back.notes.lines.filter(l => l.id === undefined || !unmarked.includes(l.id)) }, 'the import of the file written', order)
  if (canonical(back.simpledraw, 'the file read back') !== canonical(target, 'the original')) {
    const at = firstDifference(back.simpledraw, target)
    throw new WriteCheckError(`the file written does not read back as the original: they differ at ${JSON.stringify(at)}`, at)
  }
  const doc = JSON.parse(new TextDecoder().decode(bytes)) as Json
  const issues = checkOfp(doc)
  if (!isClean(issues)) {
    const all = [...issues.schemaErrors.map(e => e.message), ...issues.referenceIssues.map(i => JSON.stringify(i)), ...issues.ringIssues.map(i => JSON.stringify(i))]
    throw new WriteCheckError(`the file written is not valid OFP: ${all.join('; ')}`)
  }
  return checked
}

// The export as the public API runs it: a file the converter refuses, a file
// written that fails the write-time check, and something found that the report
// has no line for each throw a ConversionRefused, which carries a report saying
// why in the converter's own words.
export function toOfpWithReport (input: string | Json, options: ExportOptions & { names: OutputNames }): ExportResult {
  try {
    return toOfp(input, options)
  } catch (thrown) {
    // A value JSON cannot hold met in any copy the export makes is refused as a
    // value it cannot carry, like one met in the input.
    const e = thrown instanceof NotJsonError ? new ValueRefusedError([thrown.message]) : thrown
    if (e instanceof RefusedError) throw new ConversionRefused(e.message, refusedExportReport({ kind: 'refused', reason: e.message }, options.names), 'refused', causeOf(e))
    if (e instanceof WriteCheckError) throw new ConversionRefused(e.message, refusedExportReport({ kind: 'write-check' }, options.names), 'write-check')
    if (e instanceof ReportError) throw new ConversionRefused(e.message, refusedExportReport({ kind: 'report', reason: e.message }, options.names), 'report')
    throw e
  }
}

// The SimpleDraw field a core number is computed from, for the numbers arithmetic
// can take past the largest.
const SOURCE_FIELD: Readonly<Record<string, Readonly<Record<string, string>>>> = { labels: { size: 'fontSize', rotation: 'angle' }, openings: { inset: 'offset' } }

// Why a core number that is not finite cannot be written, named as the SimpleDraw
// file holds it.
function tooLargeToWrite (c: Forward['converted'][number], pointer: string): string {
  const field = SOURCE_FIELD[c.list]?.[pointer.slice(1).split('/')[0]]
  return field === undefined ? `${c.core.id as string} holds a value too large to convert` : `${c.core.id as string}'s ${field} is too large to convert`
}

// Whether a polyline's or curve's points all lie together, as the import's repair of a line
// of no length judges them; the import would drop it. What is written here has a length in
// the drawing, so this happens only where the line is moved by half a width so large that
// rounding loses that length.
function pointsTogether (core: JsonObject): boolean {
  const points = Array.isArray(core.points) ? core.points : []
  const at = core.kind === 'polyline' ? points : core.kind === 'curve' ? points.map(p => (isJsonObject(p) ? p.at : null)) : []
  const first = at[0]
  const isPoint = (p: Json | undefined): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every(x => typeof x === 'number')
  return isPoint(first) && at.every(p => isPoint(p) && Math.hypot(first[0] - p[0], first[1] - p[1]) <= SAME_POINT)
}

// Refuses a file whose core holds values the arithmetic cannot carry, each named in the
// converter's words: a number that works out to Infinity or NaN, one over MAX_MAGNITUDE, and
// a line's width so large that the line written has no length.
function refuseUnworkable (converted: Forward['converted']): void {
  const reasons: string[] = []
  for (const c of converted) {
    const infinite = notFinite(c.core)
    for (const p of infinite) reasons.push(tooLargeToWrite(c, p))
    const large = overlargeKey(c.core)
    if (large !== undefined && infinite.length === 0) reasons.push(tooLargeToWrite(c, `/${large}`))
    if (c.list === 'shapes' && c.part === undefined && pointsTogether(c.core)) reasons.push(`${c.core.id as string}'s width is too large to convert`)
  }
  // One element can hold several such numbers: each reason is given once.
  if (reasons.length > 0) throw new ValueRefusedError([...new Set(reasons)])
}

// Whether an element carries its fingerprint even where its rebuild is exact and it names
// nothing. The import then takes it for SimpleDraw's own, which it needs to:
// - keep an id without SimpleDraw's form for the kind (a dimension's is never SimpleDraw's);
// - leave the head of an opening above the wall's top where it is;
// - not list the element as another tool's (`evidence`);
// - discard what a dimension of a plain line rebuilds as (`measures`).
function alwaysMarked (c: Forward['converted'][number]): boolean {
  if (c.evidence === true || c.measures !== undefined) return true
  if (c.list === 'dimensions') return false
  return (c.list === 'openings' && coreHeadAboveWall(c.core)) || !hasForm(c.core.id as string, prefixOf(c.list, c.core, c.names !== undefined))
}

// The residue of each converted element: the difference between the SimpleDraw elements the
// import path rebuilds from its core (named by its provenance, no residue applied, in the
// drawing's context) and the originals, with the fingerprint of the core and what its
// rebuild reads. An element whose rebuild is exact and that names nothing carries none, but
// for those `alwaysMarked` picks and the openings SimpleDraw draws otherwise than their core
// says, which carry a fingerprint alone. Returns the core with each residue in place, the
// residue entries for the report, the elements rebuilt, and those openings that could not be
// marked (`unmarked`). Throws ValueRefusedError for a value too large to write or to round.
export function residues (fw: Forward, header: JsonObject, target: JsonObject, view: JsonObject, stairPattern?: number): { lists: Record<string, JsonObject[]>, entries: EntryFacts[], rebuilt: ById, unmarked: string[] } {
  const originals = byId(target)
  refuseUnworkable(fw.converted)
  const lists: Record<string, JsonObject[]> = {}
  const written = fw.converted.map(c => {
    const el = clone(c.core)
    ;(lists[c.list] ??= []).push(el)
    return el
  })
  const bare: JsonObject = { openfloorplan: READ_AS_VERSION, ...clone(header), ...clone(lists) }
  const bareById = elementsById(bare)
  const names = new Map(fw.converted.filter(c => c.names !== undefined).map(c => [c.core.id as string, c.names!]))
  const namesOf = (el: JsonObject): readonly string[] => names.get(el.id as string) ?? []
  const ctx = openingContext(target)
  const ictx = itemContext(target)
  const read = readOfp(bare)
  read.chains = new Set((read.doc.shapes as JsonObject[] | undefined ?? []).filter(el => el.kind === 'polygon' && names.has(el.id as string)))
  const rebuilt = rebuildElements(read, target, names, { stairPattern })
  const loaded = byId(view)
  const listOf = (el: JsonObject): string | undefined => (typeof el.type === 'string' ? ARRAY_OF_TYPE[el.type] : undefined)
  const drifts = heightDrifts(fw.converted.filter(c => c.list === 'stairs'))
  // The SimpleDraw ids each core element owns, in the order the rebuild met them.
  const ownedBy = new Map<string, string[]>()
  for (const [sd, by] of rebuilt.owners) {
    for (const core of by) {
      const ids = ownedBy.get(core)
      if (ids === undefined) ownedBy.set(core, [sd])
      else ids.push(sd)
    }
  }
  const walls = new Map<string, JsonObject>()
  for (const w of lists.walls ?? []) if (!walls.has(w.id as string)) walls.set(w.id as string, w)
  // Whether SimpleDraw draws an opening otherwise than its core says.
  const drawnOtherwise = (o: JsonObject): boolean => {
    const wall = walls.get(o.wall as string)
    const li = Object.hasOwn(rebuilt.elements, o.id as string) ? rebuilt.elements[o.id as string] : undefined
    return wall !== undefined && li !== undefined && rebuiltOpeningListed(o, li, wall, ctx).length > 0
  }
  // The value the app gives an element's absent key.
  const defaultOf = (el: JsonObject, path: readonly string[]): Json | undefined => {
    if (el.type === 'lineItem') return openingDefault(el, path, ctx)
    if (el.type !== 'item') return undefined
    return el.itemType === 'staircase' ? stairDefault(path, ictx.imperial) : itemDefault(el, path, ictx)
  }
  const entries: EntryFacts[] = []
  const refuse = (id: string, err: unknown): never => {
    throw err instanceof CanonicalError ? new ValueRefusedError([`${id} holds a number too large to round to OFP's precision`]) : err
  }
  const unmarked: string[] = []
  fw.converted.forEach((c, i) => {
    // A grid's line or an arc's fill is no SimpleDraw element: it goes away with the shape
    // it is part of, which carries what neither gives back.
    if (c.part !== undefined) {
      try {
        written[i].extensions = { simpledraw: { fp: fingerprint('shape', c.core), drop: true } }
      } catch (err) { refuse(c.core.id as string, err) }
      return
    }
    // A worktop makes no SimpleDraw element: the units it rests on carry what it
    // does not give back.
    if (c.list === 'worktops') return
    const id = c.core.id as string
    const mine = new Set(c.sdIds)
    for (const sd of ownedBy.get(id) ?? []) mine.add(sd)
    // What a dimension of a plain line rebuilds as is discarded: only its line counts.
    if (c.measures !== undefined) { mine.clear(); mine.add(c.measures) }
    const pick = (from: ById): ById => Object.fromEntries([...mine].filter(k => Object.hasOwn(from, k)).map(k => [k, from[k]]))
    // A chain with uneven sides is written along its middle, so its residue carries the stored
    // place of each of its points. That includes a point another line gives back, so that it
    // still comes back when that line is gone (`own`). The report is told only what the file
    // as a whole does not give back (`reported`).
    const own = rebuilt.ownPoints.get(id)
    let e: Entries
    let reported: Entries
    try {
      reported = residueEntries(pick(rebuilt.elements), pick(originals))
      e = own === undefined ? reported : residueEntries({ ...pick(rebuilt.elements), ...own }, pick(originals))
    } catch (err) {
      if (err instanceof ApplyError) throw new WriteCheckError(`the residue of ${id} cannot be written: ${err.message}`)
      throw err
    }
    if (c.carries !== undefined) [e, reported] = [carried(e, c.carries), carried(reported, c.carries)]
    entries.push(...elementEntries({ entries: reported, original: originals, loaded, rebuilt: rebuilt.elements, file: target, loadedFile: view, listOf, defaultOf, noWorktop: fw.noWorktop, heightDrifts: drifts }))
    const nothingElse = isEmpty(e, c.names) && !alwaysMarked(c)
    const otherwise = nothingElse && c.list === 'openings' && drawnOtherwise(c.core)
    if (nothingElse && !otherwise) return
    let fp: string
    try {
      const attachedTo = c.list === 'labels' && c.core.attachment === undefined ? attachmentTargetOf({ fp: '', set: e.set }, id) : undefined
      const named = attachedTo ?? c.measures
      fp = fingerprint(ELEMENT_DEFS[c.list] as ElementKind, c.core, readsOf(c.list, c.core, bare, ictx, named === undefined ? undefined : { target: named, namesOf }, bareById, c.siblings))
    } catch (err) {
      // Its fingerprint would only have marked it as SimpleDraw's: one too large to take
      // goes without, and is read back as another tool's.
      if (err instanceof CanonicalError && otherwise) { unmarked.push(id); return }
      return refuse(id, err)
    }
    const r: JsonObject = { fp }
    if (c.measures !== undefined) r.drop = true
    if (c.names !== undefined) r.ids = [...c.names]
    if (c.crowded !== undefined) r.crowded = c.crowded
    if (Object.keys(e.set).length > 0) r.set = e.set
    if (e.unset.length > 0) r.unset = e.unset
    if (c.picture !== undefined) r.picture = c.picture.sha256
    written[i].extensions = { simpledraw: r }
  })
  return { lists, entries, rebuilt: rebuilt.elements, unmarked }
}

// The entries of a residue an element carries, where it shares a SimpleDraw element
// with another.
function carried (e: Entries, carries: (tokens: readonly string[]) => boolean): Entries {
  return {
    set: Object.fromEntries(Object.entries(e.set).filter(([p]) => carries(parsePointer(p)))),
    unset: e.unset.filter(p => carries(parsePointer(p)))
  }
}

// The pictures that go in the package, by id: those the source has, each a PNG, JPEG or
// WebP within the limits, for ids that may name a file.
function picturesOf (view: JsonObject, source: PictureSource): Map<string, Picture> {
  const out = new Map<string, Picture>()
  const asked = new Set<string>()
  const data = isJsonObject(view.data) ? view.data : {}
  let total = 0
  for (const it of Array.isArray(data.items) ? data.items : []) {
    if (!isJsonObject(it) || !isImage(it) || !imageHasCoreForm(it)) continue
    const id = imageIdOf(it)!
    if (!isStoreId(id) || asked.has(id)) continue
    asked.add(id)
    const bytes = source(id)
    const type = bytes === undefined ? undefined : pictureType(bytes)
    if (bytes === undefined || type === undefined || bytes.length > MAX_PICTURE_BYTES) continue
    if (total + bytes.length > MAX_PACKAGE_PICTURE_BYTES || out.size === MAX_PACKAGE_PICTURES) continue
    total += bytes.length
    out.set(id, { name: `${id}.${type}`, sha256: sha256Hex(bytes), data: bytes })
  }
  return out
}

export function toOfp (input: string | Json, options: ExportOptions = {}): ExportResult {
  const original = typeof input === 'string' ? parseSimpleDraw(input) : input
  const lv = loadSimpleDraw(original)
  const bestEffort = options.bestEffort === true
  const unconverted = unconvertedSimpleDrawKinds(lv.view)
  if (unconverted.length > 0 && !bestEffort) throw new NotConvertedError(unconverted)

  // Best effort converts only the kinds converted; what it does not convert is held
  // whole with what the forward rules hold, and counted apart from them.
  const only = bestEffort ? convertedOnly(lv) : undefined
  const core: JsonObject = { openfloorplan: READ_AS_VERSION, ...forwardHeader(lv.view, only === undefined ? undefined : it => only.include('items', it)) }
  const canvas = canvasFromView(core)
  // A canvas whose half width or height is too small to be a number other than 0
  // gives a view with no area.
  if (canvas === undefined) throw new ValueRefusedError([`a canvas ${String(lv.view.width)} by ${String(lv.view.height)} m is too small to write as a view`])
  const { set, unset, guard } = headerEntries(lv.target, core, canvas)
  const pictures = options.images === undefined ? undefined : picturesOf(lv.view, options.images)
  const fw = only === undefined ? forward(lv, undefined, { pictures }) : forward(lv, only.include, { bestEffort: true, pictures })
  const held = only === undefined ? undefined : bestEffortHeld(lv, fw, only)
  const elements: Json[] = (held?.elements ?? fw.held).map(p => clone(p))
  // The file can hold more elements than the drawing does, since every length shown is one of
  // its own in OFP, and so more than the import that checks it reads. Counted as the import
  // counts: the file's own lists, and not what the extension holds whole.
  const count = fw.converted.length + elementCount(core)
  if (count > MAX_ELEMENTS) throw new SizeRefusedError(count, 'its OFP file would hold')
  const withResidues = residues(fw, core, lv.target, lv.view, options.stairPattern)
  Object.assign(core, withResidues.lists)
  // A file with no residue at all is read as a drawing made from OFP, and gets a new drawing's
  // header. With no header entries, this drawing's is instead the one they are taken against,
  // which differs in its measurement settings. Stating those gives the file a residue.
  if (Object.keys(set).length === 0 && unset.length === 0 && elements.length === 0 && !carriesElementResidue(core) && isJsonObject(lv.target.measurementSettings)) {
    set['/measurementSettings'] = clone(lv.target.measurementSettings)
  }

  // The import path, run on the core just written with the header's residue and
  // the elements with no core form, gives the order every array is rebuilt in.
  // Until `order` is written, its arrays are not in the order the file will give
  // them, so the drawing order is checked on the bytes written only.
  const withoutOrder = clone(core)
  const partial = fileResidue({ set, unset, guard, elements })
  if (partial) withoutOrder.extensions = { simpledraw: partial }
  const { file: rebuilt, notes } = rebuild(readOfp(withoutOrder), { stairPattern: options.stairPattern, drawingOrder: false, own: true })
  checkNotes(notes, 'the export\'s own rebuild')
  const order = orderOf(rebuilt, lv.target)

  const doc = clone(core)
  const residue = fileResidue({ set, unset, guard, elements, order })
  if (residue) doc.extensions = { simpledraw: residue }
  options.fault?.(doc)
  const ofp = inSchemaOrder(doc)
  const bytes = new TextEncoder().encode(JSON.stringify(ofp, null, 2) + '\n')
  const checkedSha256 = writeTimeCheck(bytes, lv.target, options.stairPattern, [...(fw.listed.get('drawing order') ?? [])], withResidues.unmarked)

  // `plan.json` too large for a package: the drawing goes out alone, its images linked.
  const used = new Map(fw.converted.flatMap(c => (c.picture === undefined ? [] : [[c.picture.name, c.picture] as const])))
  if (used.size > 0 && bytes.length > MAX_PLAN_BYTES) return toOfp(input, { ...options, images: undefined })
  const names = options.names ?? { input: 'input', output: 'input.ofp.json' }

  const listed: Listed = new Map()
  for (const [k, ids] of fw.listed) listed.set(k, new Set(ids))
  for (const [k, ids] of held?.listed ?? []) listed.set(k, new Set([...(listed.get(k) ?? []), ...ids]))
  for (const k of headerListed(lv.view)) listed.set(k, new Set([...(listed.get(k) ?? []), HEADER_ID]))
  const entries = [
    ...fileLevelEntries({
      target: lv.target,
      loaded: lv.view,
      rebuiltHeader: rebuildHeader(core, canvas, 'residue'),
      header: { set, unset },
      // What best effort holds is counted by kind, never by its residue entries.
      elements: fw.held.map(p => clone(p)),
      listOf: el => (typeof el.type === 'string' ? ARRAY_OF_TYPE[el.type] : undefined)
    }),
    ...withResidues.entries
  ]
  const report = exportReport(
    { original: original as JsonObject, removed: lv.removed, attachmentsRemoved: lv.attachmentsRemoved, listed, entries, headerColours: headerColours(lv.view), bestEffort },
    { input: names.input, output: used.size > 0 ? names.packageOutput ?? names.output : names.output },
    options.declarations
  )
  const inPackage = [...used.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
  return { ofp, bytes, pictures: inPackage, checkedSha256, removed: lv.removed, attachmentsRemoved: lv.attachmentsRemoved, repairs: lv.repairs, report, reportText: formatReport(report) }
}

// The elements of a SimpleDraw file by id: the first element with each id, in the
// format's array order.
export function byId (file: JsonObject): ById {
  const data = isJsonObject(file.data) ? file.data : {}
  const out: ById = {}
  for (const list of ELEMENT_ARRAYS) {
    for (const el of Array.isArray(data[list]) ? data[list] : []) {
      if (isJsonObject(el) && typeof el.id === 'string' && !Object.hasOwn(out, el.id)) out[el.id] = el
    }
  }
  return out
}
