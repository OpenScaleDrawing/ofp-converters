import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { render } from '@open-scale-drawing/svg-renderer'
import { outputPath, run, type Deps, type Io } from '../../cli/run.ts'
import { exampleText } from '../lib/examples.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const main = path.resolve(here, '../../cli/main.ts')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-render-test-'))
after(() => { fs.rmSync(root, { recursive: true, force: true }) })

let counter = 0
function dir (): string {
  const d = path.join(root, `t${++counter}`)
  fs.mkdirSync(d, { recursive: true })
  return d
}

function plan (images: unknown[] = []): string {
  const doc = JSON.parse(exampleText('01-single-room.json')) as Record<string, unknown>
  if (images.length > 0) doc.images = images
  return JSON.stringify(doc)
}

function image (id: string, src: string): unknown {
  return { id, src, position: [0, 0], width: 1, height: 1 }
}

interface Captured { code: number, out: string, err: string, calls: Array<Record<string, unknown>> }

/** Runs the command in this process with the real renderer, recording what it was given. */
function cli (args: string[]): Captured {
  const captured: Captured = { code: -1, out: '', err: '', calls: [] }
  const io: Io = { stdout: s => { captured.out += s }, stderr: s => { captured.err += s } }
  const deps: Deps = {
    render: (input, options) => {
      captured.calls.push(options as Record<string, unknown>)
      return render(input, options)
    }
  }
  captured.code = run(args, io, deps)
  return captured
}

function write (d: string, name: string, content: string | Uint8Array): string {
  const p = path.join(d, name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, content)
  return p
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s)
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

// --- exit codes, run as a real process --------------------------------------

function process_ (args: string[]): { status: number | null, stdout: string, stderr: string } {
  const r = spawnSync(process.execPath, [main, ...args], { encoding: 'utf8', timeout: 60_000 })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

test('exit 0: the svg is written next to the file and the report goes to stderr, not stdout', () => {
  const d = dir()
  const file = write(d, 'house.ofp.json', plan())
  const r = process_([file])
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /^ofp-render: not drawn: door-1:/m)
  assert.match(fs.readFileSync(path.join(d, 'house.svg'), 'utf8'), /^<svg xmlns=/)
})

test('exit 2: a file the renderer rejects, with the reason on stderr and no output written', () => {
  const d = dir()
  const file = write(d, 'bad.ofp.json', '{"levels": []}')
  const r = process_([file])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /^ofp-render: rejected: /m)
  assert.equal(fs.existsSync(path.join(d, 'bad.svg')), false)
})

test('exit 3: a file that is not there, and a folder given as the file', () => {
  const d = dir()
  assert.equal(process_([path.join(d, 'missing.ofp.json')]).status, 3)
  assert.equal(process_([d]).status, 3)
})

test('exit 4: an output that cannot be written', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan())
  const r = process_([file, '-o', path.join(d, 'no-such-folder', 'a.svg')])
  assert.equal(r.status, 4)
  assert.match(r.stderr, /cannot write/)
})

test('exit 1: no file, an unknown option, --view with --all, and an output that would overwrite the input', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan())
  assert.equal(process_([]).status, 1)
  assert.equal(process_([file, '--nonsense']).status, 1)
  assert.equal(process_([file, '--view', 'x', '--all']).status, 1)
  assert.equal(process_([file, '-o', file]).status, 1)
  assert.equal(fs.readFileSync(file, 'utf8'), plan())
})

test('--help prints usage to stdout and exits 0', () => {
  const r = process_(['--help'])
  assert.equal(r.status, 0)
  assert.match(r.stdout, /^usage: ofp-render/)
})

// --- output names ------------------------------------------------------------

test('the output name strips .ofp.json or .ofp.zip, else the last extension, and stays in the input\'s folder', () => {
  assert.equal(outputPath(path.join('d', 'a.ofp.json')), path.join('d', 'a.svg'))
  assert.equal(outputPath('a.ofp.zip'), 'a.svg')
  assert.equal(outputPath('A.OFP.JSON'), 'A.svg')
  assert.equal(outputPath('plan.json'), 'plan.svg')
  assert.equal(outputPath('plan'), 'plan.svg')
  assert.equal(outputPath('a.b.ofp.json'), 'a.b.svg')
  assert.equal(outputPath('.ofp.json'), 'output.svg')
})

test('-o names the output', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan())
  const out = path.join(d, 'other.svg')
  const r = cli([file, '-o', out])
  assert.equal(r.code, 0)
  assert.equal(fs.existsSync(out), true)
  assert.equal(fs.existsSync(path.join(d, 'a.svg')), false)
})

// --- options -----------------------------------------------------------------

test('with no options the renderer is given only the fixed hairline', () => {
  const d = dir()
  const r = cli([write(d, 'a.ofp.json', plan())])
  assert.deepEqual(r.calls, [{ hairline: 'fixed' }])
})

for (const [args, expected] of [
  [['--no-item-symbols'], { itemSymbols: false }],
  [['--no-style'], { style: false }],
  [['--levels', 'ground,first'], { levels: ['ground', 'first'] }],
  [['--levels', 'ground'], { levels: ['ground'] }],
  [['--view', 'front'], { view: 'front' }],
  [['--all'], { view: null }],
  [['--bounds'], { bounds: true }]
] as Array<[string[], Record<string, unknown>]>) {
  test(`${args.join(' ')} reaches the renderer as ${JSON.stringify(expected)}`, () => {
    const d = dir()
    const r = cli([write(d, 'a.ofp.json', plan()), ...args])
    assert.equal(r.code, 0)
    assert.deepEqual(r.calls, [{ hairline: 'fixed', ...expected }])
  })
}

test('the options change the drawing', () => {
  const d = dir()
  const text03 = exampleText('03-two-level-house.json')
  const file = write(d, 'h.ofp.json', text03)
  const svg = (...args: string[]): string => {
    const out = path.join(d, `o${++counter}.svg`)
    assert.equal(cli([file, '-o', out, ...args]).code, 0)
    return fs.readFileSync(out, 'utf8')
  }
  const all = svg()
  const levels = (JSON.parse(text03) as { levels: Array<{ id: string }> }).levels.map(l => l.id)
  assert.ok(levels.length >= 2)
  assert.notEqual(svg('--levels', levels[0]), all)
})

test('--view and --all both select the whole file or a view as the library does', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan())
  const viaCli = (args: string[]): string => {
    const out = path.join(d, `v${++counter}.svg`)
    cli([file, '-o', out, ...args])
    return fs.readFileSync(out, 'utf8')
  }
  const fixed = { hairline: 'fixed' as const }
  assert.equal(viaCli(['--all']), render(plan(), { ...fixed, view: null }).svg)
  assert.equal(viaCli(['--bounds']), render(plan(), { ...fixed, bounds: true }).svg)
})

test('the report names what the renderer dropped, one entry a line, on stderr', () => {
  const d = dir()
  const doc = JSON.parse(plan()) as { walls: Array<Record<string, unknown>> }
  doc.walls[0].leftWidth = 'wide'
  const r = cli([write(d, 'a.ofp.json', JSON.stringify(doc))])
  assert.equal(r.code, 0)
  assert.equal(r.out, '')
  assert.match(r.err, /^ofp-render: dropped: w-south: .*leftWidth/m)
  for (const line of r.err.split('\n').filter(l => l !== '')) assert.match(line, /^ofp-render: /)
})

// --- packages ----------------------------------------------------------------

function zip (entries: Record<string, Uint8Array | string>, level: 0 | 1 = 1): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(entries)) files[name] = typeof content === 'string' ? text(content) : content
  return zipSync(files, { level })
}

test('a .ofp.zip with plan.json and an asset renders, names its output without .ofp.zip, and supplies the asset', () => {
  const d = dir()
  const file = write(d, 'house.ofp.zip', zip({ 'plan.json': plan([image('pic', 'assets/floor.png')]), 'assets/floor.png': PNG }))
  const r = cli([file])
  assert.equal(r.code, 0)
  assert.equal(fs.existsSync(path.join(d, 'house.svg')), true)
  const assets = r.calls[0].assets as Record<string, Uint8Array>
  assert.deepEqual(Object.keys(assets), ['assets/floor.png'])
  assert.deepEqual(Array.from(assets['assets/floor.png']), Array.from(PNG))
})

test('a package is recognised by its bytes, whatever its name', () => {
  const d = dir()
  const file = write(d, 'house.ofp.json', zip({ 'plan.json': plan() }))
  assert.equal(cli([file]).code, 0)
})

test('only plan.json and referenced assets are inflated: a large unreferenced entry is never read', () => {
  const d = dir()
  const file = write(d, 'a.ofp.zip', zip({ 'plan.json': plan(), 'assets/huge.bin': new Uint8Array(80 * 1024 * 1024) }))
  assert.equal(cli([file]).code, 0)
})

test('a zip without plan.json is rejected (exit 2)', () => {
  const d = dir()
  const file = write(d, 'a.ofp.zip', zip({ 'other.json': plan(), 'assets/x.png': PNG }))
  const r = cli([file])
  assert.equal(r.code, 2)
  assert.match(r.err, /no plan\.json/)
  assert.equal(fs.existsSync(path.join(d, 'a.svg')), false)
})

test('a plan.json that is not at the root does not count', () => {
  const d = dir()
  assert.equal(cli([write(d, 'a.ofp.zip', zip({ 'sub/plan.json': plan() }))]).code, 2)
})

test('an empty zip is rejected (exit 2)', () => {
  const d = dir()
  assert.equal(cli([write(d, 'a.ofp.zip', zip({}))]).code, 2)
})

test('a damaged zip is rejected (exit 2), not a crash', () => {
  const d = dir()
  const good = zip({ 'plan.json': plan() })
  const damaged = good.slice(0, 60)
  assert.equal(cli([write(d, 'a.ofp.zip', damaged)]).code, 2)
})

/** Sets the uncompressed size the local header and the central directory declare for every entry. */
function declareSize (bytes: Uint8Array, size: number): Uint8Array {
  const out = Uint8Array.from(bytes)
  const view = new DataView(out.buffer)
  for (let i = 0; i + 4 <= out.length; i++) {
    const signature = view.getUint32(i, true)
    if (signature === 0x04034b50) view.setUint32(i + 22, size, true)
    else if (signature === 0x02014b50) view.setUint32(i + 24, size, true)
  }
  return out
}

test('a plan.json that inflates past 50 MB is aborted and reported, whatever size the zip declares', () => {
  const d = dir()
  const bomb = declareSize(zip({ 'plan.json': new Uint8Array(60 * 1024 * 1024) }), 10)
  assert.ok(bomb.length < 1024 * 1024)
  const r = cli([write(d, 'a.ofp.zip', bomb)])
  assert.equal(r.code, 2)
  assert.match(r.err, /^ofp-render: rejected: "plan\.json" is larger than 52428800 bytes when inflated/m)
  assert.equal(fs.existsSync(path.join(d, 'a.svg')), false)
})

test('a referenced image that inflates past 10 MB is aborted and reported', () => {
  const d = dir()
  const bomb = declareSize(zip({ 'plan.json': plan([image('p', 'big.png')]), 'big.png': new Uint8Array(11 * 1024 * 1024) }), 10)
  const r = cli([write(d, 'a.ofp.zip', bomb)])
  assert.equal(r.code, 2)
  assert.match(r.err, /"big\.png" is larger than 10485760 bytes when inflated/)
})

test('assets that together inflate past 200 MB are aborted and reported', () => {
  const d = dir()
  const names = Array.from({ length: 21 }, (_, i) => `a${i}.png`)
  const block = new Uint8Array(10 * 1024 * 1024)
  const entries: Record<string, Uint8Array | string> = { 'plan.json': plan(names.map((n, i) => image(`i${i}`, n))) }
  for (const n of names) entries[n] = block
  const r = cli([write(d, 'a.ofp.zip', zip(entries))])
  assert.equal(r.code, 2)
  assert.match(r.err, /larger than 209715200 bytes when inflated/)
})

test('a zip with more than 1,000 entries is rejected', () => {
  const d = dir()
  const entries: Record<string, Uint8Array | string> = { 'plan.json': plan() }
  for (let i = 0; i < 1000; i++) entries[`f${i}`] = ''
  const r = cli([write(d, 'a.ofp.zip', zip(entries))])
  assert.equal(r.code, 2)
  assert.match(r.err, /more than 1000 entries/)
})

test('a zip with 1,000 entries is accepted', () => {
  const d = dir()
  const entries: Record<string, Uint8Array | string> = { 'plan.json': plan() }
  for (let i = 0; i < 999; i++) entries[`f${i}`] = ''
  assert.equal(cli([write(d, 'a.ofp.zip', zip(entries))]).code, 0)
})

// --- asset confinement -------------------------------------------------------

test('an asset inside the assets folder is read and supplied; a data: source is left to the renderer', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan([image('a', 'pics/floor.png'), image('b', 'data:image/png;base64,AAAA')]))
  write(d, 'pics/floor.png', PNG)
  const r = cli([file, '--assets', d])
  assert.equal(r.code, 0)
  const assets = r.calls[0].assets as Record<string, Uint8Array>
  assert.deepEqual(Object.keys(assets), ['pics/floor.png'])
  assert.doesNotMatch(r.err, /was not read/)
})

test('without --assets, a plain file\'s images are looked for beside it', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan([image('a', 'floor.png')]))
  write(d, 'floor.png', PNG)
  const r = cli([file])
  assert.deepEqual(Object.keys(r.calls[0].assets as object), ['floor.png'])
})

test('an assets folder that is not there is unreadable (exit 3)', () => {
  const d = dir()
  assert.equal(cli([write(d, 'a.ofp.json', plan()), '--assets', path.join(d, 'nope')]).code, 3)
})

const refusals: Array<[string, string]> = [
  ['a leading ..', '../secret.png'],
  ['a .. inside', 'pics/../../secret.png'],
  ['a backslash ..', '..\\secret.png'],
  ['an absolute path', '/etc/passwd'],
  ['a Windows drive path', 'C:\\Windows\\win.ini'],
  ['a drive-relative path', 'C:win.ini'],
  ['a UNC path', '\\\\server\\share\\x.png'],
  ['a UNC path with slashes', '//server/share/x.png'],
  ['an http URL', 'http://example.com/x.png'],
  ['an https URL', 'https://example.com/x.png'],
  ['a file URL', 'file:///etc/passwd'],
  ['an ftp URL', 'ftp://example.com/x.png']
]

for (const [what, src] of refusals) {
  test(`an asset source that is ${what} is rejected and not supplied`, () => {
    const d = dir()
    write(d, 'secret.png', PNG)
    const inner = path.join(d, 'inner')
    fs.mkdirSync(inner)
    const file = write(d, 'a.ofp.json', plan([image('img1', src)]))
    const r = cli([file, '--assets', inner])
    assert.equal(r.code, 0)
    assert.equal(r.calls[0].assets, undefined)
    assert.match(r.err, /^ofp-render: image: img1: .* was not read: /m)
  })
}

test('a source that is a link out of the assets folder is rejected after realpath', () => {
  const d = dir()
  const outside = path.join(d, 'outside')
  const inner = path.join(d, 'inner')
  fs.mkdirSync(outside)
  fs.mkdirSync(inner)
  write(outside, 'secret.png', PNG)
  fs.symlinkSync(outside, path.join(inner, 'link'), 'junction')
  assert.ok(fs.realpathSync(path.join(inner, 'link/secret.png')).includes('outside'))
  const file = write(d, 'a.ofp.json', plan([image('img1', 'link/secret.png')]))
  const r = cli([file, '--assets', inner])
  assert.equal(r.code, 0)
  assert.equal(r.calls[0].assets, undefined)
  assert.match(r.err, /outside the assets folder/)
})

test('a package asset with an unsafe source is not taken from the package', () => {
  const d = dir()
  const file = write(d, 'a.ofp.zip', zip({ 'plan.json': plan([image('img1', '../x.png')]), '../x.png': PNG }))
  const r = cli([file])
  assert.equal(r.code, 0)
  assert.equal(r.calls[0].assets, undefined)
  assert.match(r.err, /leaves its folder/)
})

test('an asset over 10 MB is not read', () => {
  const d = dir()
  const file = write(d, 'a.ofp.json', plan([image('img1', 'big.png')]))
  write(d, 'big.png', new Uint8Array(10 * 1024 * 1024 + 1))
  const r = cli([file])
  assert.equal(r.calls[0].assets, undefined)
  assert.match(r.err, /larger than 10485760 bytes/)
})

// --- end to end: the image's bytes reach the written SVG ---------------------

/** The hrefs of the <image> elements in the SVG file written at p. */
function imageHrefs (p: string): string[] {
  const svg = fs.readFileSync(p, 'utf8')
  return [...svg.matchAll(/<image\b[^>]*?\bxlink:href="([^"]*)"/g)].map(m => m[1])
}

const PNG_HREF = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`

test('end to end, a .ofp.zip: the packaged PNG is written into the SVG as a data: URL of its bytes', () => {
  const d = dir()
  const file = write(d, 'house.ofp.zip', zip({ 'plan.json': plan([image('pic', 'assets/floor.png')]), 'assets/floor.png': PNG }))
  const r = process_([file])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(imageHrefs(path.join(d, 'house.svg')), [PNG_HREF])
})

test('end to end, a .ofp.json with --assets: the PNG from that folder is written into the SVG as a data: URL of its bytes', () => {
  const d = dir()
  const file = write(d, 'house.ofp.json', plan([image('pic', 'pics/floor.png')]))
  const assets = path.join(d, 'elsewhere')
  write(assets, 'pics/floor.png', PNG)
  const r = process_([file, '--assets', assets])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(imageHrefs(path.join(d, 'house.svg')), [PNG_HREF])
})
