// Images (spec section 10): drawn only from bytes the caller supplies or a
// `data:` URL in the file, sniffed by content, carried as a base64 `data:`
// URL whose media type comes from the sniff, defined once per picture and
// shown by a <use>; otherwise an empty frame, and the report names the
// image. Placed by the placement rule and counter-flipped, so the picture's
// top row is at the top.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render, type RenderOptions } from '../../src/index.ts'
import { base64, parseDataUrl, Pictures, sniffImage } from '../../src/images.ts'
import { MAX_DRAWING_IMAGE_BYTES, MAX_IMAGE_BYTES } from '../../src/read/limits.ts'
import { png } from '../lib/png.ts'
import { attrs, drawn } from '../lib/svg.ts'
import { assertWellFormedXml } from '../lib/xml.ts'

type Obj = Record<string, unknown>
const RED = [255, 0, 0] as const
const BLUE = [0, 0, 255] as const
/** One pixel wide, two high: red on top. */
const redTop = png([[RED], [BLUE]])
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0])
const WEBP = new Uint8Array([...utf8('RIFF'), 4, 0, 0, 0, ...utf8('WEBPVP8 ')])
const SVG = utf8('<?xml version="1.0"?>\n<!-- a picture -->\n<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
const HTML = utf8('<!DOCTYPE html><html><body><script>alert(1)</script></body></html>')

function image (src: string, extra: Obj = {}): Obj {
  return { id: 'img', src, position: [10, 5], width: 2, height: 1, ...extra }
}

function renderImages (images: Obj[], options: RenderOptions = {}): { svg: string, result: ReturnType<typeof render> } {
  const result = render(JSON.stringify({ openfloorplan: '0.0.1', images }), options)
  const svg = result.svg ?? ''
  // The XML check is slow on a picture of megabytes, so each base64 body is
  // checked for its alphabet and then left out of it.
  assertWellFormedXml(svg.replace(/(xlink:href="data:[^;"]*;base64,)([^"]*)"/g, (_, head: string, body: string) => {
    assert.match(body, /^[A-Za-z0-9+/]*={0,2}$/)
    return `${head}"`
  }))
  return { svg, result }
}

/** The picture a drawn image shows (the href of the symbol its <use> names), or undefined when it is drawn as a frame. */
function hrefOf (svg: string, id = 'img'): string | undefined {
  const g = drawn(svg, id)
  if (g.includes('<rect ')) return undefined
  const ref = attrs(g, 'xlink:href')[0]
  assert.ok(ref.startsWith('#'), ref)
  const m = new RegExp(`<symbol id="${ref.slice(1)}" viewBox="0 0 1 1" preserveAspectRatio="none"><image width="1" height="1" preserveAspectRatio="none" xlink:href="([^"]*)"/></symbol>`).exec(svg)
  assert.ok(m, `no picture ${ref}`)
  return m[1]
}

// ---- sniffing and data: URLs ----

test('each signature: PNG, JPEG and WebP by their bytes, SVG by its text; HTML is none', () => {
  assert.equal(sniffImage(redTop), 'image/png')
  assert.equal(sniffImage(JPEG), 'image/jpeg')
  assert.equal(sniffImage(WEBP), 'image/webp')
  assert.equal(sniffImage(SVG), 'image/svg+xml')
  assert.equal(sniffImage(utf8('  <svg>')), 'image/svg+xml')
  assert.equal(sniffImage(HTML), undefined)
  assert.equal(sniffImage(utf8('<svgfoo/>')), undefined)
  assert.equal(sniffImage(utf8('<!DOCTYPE svg [<!ENTITY a "b">]><svg/>')), undefined, 'a DOCTYPE with an internal subset is refused')
  // Inert SVG only: any DOCTYPE, or a processing instruction, could name something an editor fetches.
  assert.equal(sniffImage(utf8('<!DOCTYPE svg><svg/>')), undefined, 'a DOCTYPE is refused')
  assert.equal(sniffImage(utf8('<!DOCTYPE svg SYSTEM "http://example.com/svg.dtd"><svg/>')), undefined, 'an external DOCTYPE is refused')
  assert.equal(sniffImage(utf8('<?xml-stylesheet href="http://example.com/s.css"?><svg/>')), undefined, 'xml-stylesheet is refused')
  assert.equal(sniffImage(utf8('<?xml version="1.0"?><?xml-stylesheet href="s.css"?><svg/>')), undefined, 'xml-stylesheet after the declaration is refused')
  assert.equal(sniffImage(utf8('<!-- c --><?xml version="1.0"?><svg/>')), undefined, 'a declaration not first is refused')
  assert.equal(sniffImage(utf8(' \n<?xml version="1.0"?><svg/>')), undefined, 'whitespace before the declaration is refused, as XML requires')
  assert.equal(sniffImage(new Uint8Array([0xff, 0xfe, 0x3c, 0])), undefined, 'not UTF-8')
})

test('a data: URL with a charset and percent-encoding is decoded; base64 with spaces and no padding too; a "#" ends it', () => {
  const svgText = '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
  const r = parseDataUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`)
  assert.ok(typeof r !== 'string')
  assert.equal(r.mediaType, 'image/svg+xml;charset=utf-8')
  assert.equal(new TextDecoder().decode(r.bytes), svgText)
  const s = parseDataUrl('DATA:image/png ; Base64 ,aGVs bG8')
  assert.ok(typeof s !== 'string')
  assert.equal(new TextDecoder().decode(s.bytes), 'hello')
  const h = parseDataUrl('data:,a%20b#frag')
  assert.ok(typeof h !== 'string')
  assert.equal(new TextDecoder().decode(h.bytes), 'a b')
  assert.equal(parseDataUrl('data:image/png;base64,a'), 'its base64 data is not valid')
  assert.equal(parseDataUrl('data:image/png;base64'), 'a data: URL with no comma')
  assert.equal(base64(utf8('hello')), 'aGVsbG8=')
})

// ---- drawing ----

test('a PNG in a data: URL is defined once as a unit-square <image> (xlink:href, which desktop editors read too) and shown by a <use> stretched to width by height', () => {
  const { svg, result } = renderImages([image(`data:image/png;base64,${b64(redTop)}`)], { idPrefix: 'p' })
  const id = /<defs><symbol id="(p-image-[0-9a-f]{16})" /.exec(svg)?.[1]
  assert.ok(id, 'a picture id of the prefix and a hash')
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink" viewBox="[^"]*"><defs><symbol /)
  assert.equal(drawn(svg, 'img'), `<g data-ofp-id="img"><use transform="translate(10,5) scale(1,-1)" x="-1" y="-0.5" width="2" height="1" xlink:href="#${id}"/></g>`)
  assert.equal(hrefOf(svg), `data:image/png;base64,${b64(redTop)}`)
  assert.deepEqual(result.report.images, [])
})

test('a drawing with no picture declares no xlink namespace and has no picture definitions', () => {
  const { svg } = renderImages([image('missing.png')])
  assert.doesNotMatch(svg, /xmlns:xlink|<symbol|<use /)
})

test('one asset named by 1,000 images: its bytes are written once, and each image is a <use> of them', () => {
  const images = Array.from({ length: 1000 }, (_, i) => image('a.png', { id: `img${i}`, position: [i, 0] }))
  const { svg, result } = renderImages(images, { assets: { 'a.png': redTop } })
  assert.equal(svg.split(b64(redTop)).length - 1, 1)
  assert.equal(svg.match(/<symbol /g)?.length, 1)
  assert.equal(svg.match(/<use /g)?.length, 1000)
  assert.equal(hrefOf(svg, 'img999'), `data:image/png;base64,${b64(redTop)}`)
  assert.deepEqual(result.report.images, [])
})

test('different sources with the same bytes, and the same data: URL twice, share one picture', () => {
  const data = `data:image/png;base64,${b64(redTop)}`
  const { svg } = renderImages([image('a.png'), image('b.png', { id: 'img2' }), image(data, { id: 'img3' }), image(data, { id: 'img4' })], { assets: { 'a.png': redTop, 'b.png': redTop.slice() } })
  assert.equal(svg.match(/<symbol /g)?.length, 1)
  assert.equal(svg.split(b64(redTop)).length - 1, 1)
})

test('pictures past the drawing\'s image budget are frames, reported; a picture already defined is still shown', () => {
  const p = new Pictures('p', { a: redTop, b: JPEG, c: WEBP, d: redTop.slice() }, redTop.length + JPEG.length)
  const a = p.forSrc('a')
  const b = p.forSrc('b')
  assert.ok(a.ok && b.ok && a.id !== b.id)
  const c = p.forSrc('c')
  assert.equal(c.ok, false)
  assert.match((c as { reason: string }).reason, /limited to .* MB together/)
  assert.deepEqual(p.forSrc('a'), a)
  // A copy of a defined picture, in another array, is that picture: it costs nothing once the budget is spent.
  assert.deepEqual(p.forSrc('d'), a)
  assert.equal(p.defs.length, 2)
})

test('seven identical 9 MB pictures in seven arrays count once against the budget: one picture, no frames', () => {
  const bytes = new Uint8Array(9 * 1024 * 1024)
  bytes.set(redTop.subarray(0, 8))
  const assets: Record<string, Uint8Array> = {}
  for (let i = 0; i < 7; i++) assets[`p${i}.png`] = bytes.slice()
  const { svg, result } = renderImages(Array.from({ length: 7 }, (_, i) => image(`p${i}.png`, { id: `img${i}` })), { assets })
  assert.equal(svg.match(/<symbol /g)?.length, 1)
  assert.equal(svg.match(/<use /g)?.length, 7)
  assert.deepEqual(result.report.images, [])
})

test('two renders of one file, with different assets or a different view: an id shared by two drawings is always the same picture', () => {
  const other = png([[BLUE], [RED]])
  const file = JSON.stringify({
    openfloorplan: '0.0.1',
    images: [image('a.png', { id: 'a', tags: ['first'] }), image('b.png', { id: 'b', tags: ['second'] })],
    views: [{ id: 'first', rules: [{ tag: 'second', visible: false }] }, { id: 'second', rules: [{ tag: 'first', visible: false }] }]
  })
  const pictures = (svg: string): Map<string, string> => new Map([...svg.matchAll(/<symbol id="([^"]*)"[^>]*><image [^>]*xlink:href="([^"]*)"/g)].map(m => [m[1], m[2]]))
  const renders = [
    render(file, { view: null, assets: { 'a.png': redTop, 'b.png': other } }),
    render(file, { view: null, assets: { 'b.png': other } }),
    render(file, { view: null, assets: { 'a.png': other, 'b.png': redTop } }),
    render(file, { view: 'first', assets: { 'a.png': redTop, 'b.png': other } }),
    render(file, { view: 'second', assets: { 'a.png': redTop, 'b.png': other } })
  ].map(r => pictures(r.svg ?? ''))
  assert.deepEqual(renders.map(m => m.size), [2, 1, 2, 1, 1], 'the views each show one image')
  // Across all five drawings, as on one page: no id names two pictures. (One picture may have several ids.)
  const byId = new Map<string, string>()
  for (const m of renders) {
    for (const [id, href] of m) {
      assert.equal(byId.get(id) ?? href, href, `${id} names two pictures`)
      byId.set(id, href)
    }
  }
  assert.equal(new Set(byId.values()).size, 2)
})

test('the default id prefix differs with the options that change the drawing, so a bounds clip does too', () => {
  const file = JSON.stringify({ openfloorplan: '0.0.1', views: [{ id: 'v', bounds: [[0, 0], [1, 0], [1, 1]] }, { id: 'w', bounds: [[0, 0], [2, 0], [2, 1]] }] })
  const clip = (options: RenderOptions): string => /clipPath id="([^"]*)"/.exec(render(file, { bounds: true, ...options }).svg ?? '')?.[1] ?? ''
  assert.notEqual(clip({ view: 'v' }), clip({ view: 'w' }))
  assert.equal(clip({ view: 'v' }), clip({ view: 'v' }))
  assert.notEqual(clip({ view: 'v' }), clip({ view: 'v', style: false }))
  assert.notEqual(clip({ view: 'v' }), clip({ view: 'v', hairline: 'fixed' }))
})

test('in a render, six distinct 10 MB pictures pass the 50 MB budget: the sixth is a frame, reported', () => {
  assert.equal(MAX_DRAWING_IMAGE_BYTES, 50 * 1024 * 1024)
  const assets: Record<string, Uint8Array> = {}
  for (let i = 0; i < 6; i++) {
    const bytes = new Uint8Array(MAX_IMAGE_BYTES)
    bytes.set(redTop.subarray(0, 8))
    bytes[8] = i
    assets[`p${i}.png`] = bytes
  }
  const { svg, result } = renderImages(Array.from({ length: 6 }, (_, i) => image(`p${i}.png`, { id: `img${i}` })), { assets })
  assert.equal(svg.match(/<symbol /g)?.length, 5)
  assert.ok(hrefOf(svg, 'img4'))
  assert.equal(hrefOf(svg, 'img5'), undefined)
  assert.deepEqual(result.report.images.map(e => e.id), ['img5'])
  assert.match(result.report.images[0].message, /limited to 50 MB together/)
})

test('the media type comes from the sniff: JPEG, WebP and SVG bytes labelled otherwise are written as what they are', () => {
  for (const [bytes, type] of [[JPEG, 'image/jpeg'], [WEBP, 'image/webp'], [SVG, 'image/svg+xml']] as const) {
    const { svg } = renderImages([image(`data:image/png;base64,${b64(bytes)}`)])
    assert.equal(hrefOf(svg), `data:${type};base64,${b64(bytes)}`, type)
  }
})

test('HTML bytes labelled image/png, and a data:text/html source: empty frames, reported, nothing of the HTML written', () => {
  for (const src of [`data:image/png;base64,${b64(HTML)}`, `data:text/html,${encodeURIComponent(new TextDecoder().decode(HTML))}`]) {
    const { svg, result } = renderImages([image(src)])
    assert.equal(hrefOf(svg), undefined)
    assert.match(drawn(svg, 'img'), /<rect transform="translate\(10,5\)" x="-1" y="-0\.5" width="2" height="1" fill="none"/)
    assert.doesNotMatch(svg, /script|<html|base64/i)
    assert.deepEqual(result.report.images.map(e => [e.row, e.id]), [['image', 'img']])
    assert.match(result.report.images[0].message, /not a PNG, JPEG, WebP or SVG image/)
  }
})

test('an SVG with an external href and a script is carried as an <image>, never as markup', () => {
  const evil = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image href="https://example.com/x.png" width="1" height="1"/><script>alert(1)</script></svg>'
  const { svg, result } = renderImages([image(`data:image/svg+xml,${encodeURIComponent(evil)}`)])
  assert.equal(hrefOf(svg), `data:image/svg+xml;base64,${b64(utf8(evil))}`)
  assert.doesNotMatch(svg, /example\.com|<script/)
  assert.equal(svg.match(/<image /g)?.length, 1)
  assert.deepEqual(result.report.images, [])
})

test('an image over 10 MB decoded, in a data: URL or supplied, is an empty frame and reported', () => {
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1)
  big.set(redTop.subarray(0, 8))
  const viaData = renderImages([image(`data:image/png;base64,${b64(big)}`)])
  assert.equal(hrefOf(viaData.svg), undefined)
  assert.match(viaData.result.report.images[0].message, /over the 10 MB limit/)
  const viaAssets = renderImages([image('big.png')], { assets: { 'big.png': big } })
  assert.equal(hrefOf(viaAssets.svg), undefined)
  assert.match(viaAssets.result.report.images[0].message, /over the 10 MB limit/)
  // Exactly at the limit is drawn.
  const atLimit = renderImages([image('ok.png')], { assets: new Map([['ok.png', big.subarray(0, MAX_IMAGE_BYTES)]]) })
  assert.ok(hrefOf(atLimit.svg)?.startsWith('data:image/png;base64,'))
})

test('an image the caller did not supply: an empty frame at its size and position, the report naming it (worked example)', () => {
  const { svg, result } = renderImages([image('assets/ground-floor.png', { rotation: 30 })])
  assert.match(drawn(svg, 'img'), /^<g data-ofp-id="img"><rect transform="translate\(10,5\) rotate\(-30\)" x="-1" y="-0\.5" width="2" height="1" fill="none" stroke="#000000"/)
  assert.deepEqual(result.report.images.map(e => [e.row, e.id]), [['image', 'img']])
  assert.match(result.report.images[0].message, /"assets\/ground-floor\.png" was not supplied/)
})

test('supplied assets: by src exactly as written, as a Map or a plain object; the type from the bytes, not the name', () => {
  const asMap = renderImages([image('photo.jpg')], { assets: new Map([['photo.jpg', redTop]]) })
  assert.equal(hrefOf(asMap.svg), `data:image/png;base64,${b64(redTop)}`)
  const asObject = renderImages([image('photo.jpg')], { assets: { 'photo.jpg': redTop } })
  assert.equal(hrefOf(asObject.svg), hrefOf(asMap.svg))
  // A supplied asset wins over the data: URL it is keyed by.
  const src = `data:image/png;base64,${b64(HTML)}`
  assert.equal(hrefOf(renderImages([image(src)], { assets: { [src]: redTop } }).svg), `data:image/png;base64,${b64(redTop)}`)
  // Only the object's own keys count.
  const proto = renderImages([image('toString'), image('__proto__', { id: 'img2' })], { assets: {} })
  assert.equal(hrefOf(proto.svg), undefined)
  assert.equal(hrefOf(proto.svg, 'img2'), undefined)
  assert.equal(proto.result.report.images.length, 2)
})

// ---- orientation ----

type M = [number, number, number, number, number, number]
const mul = (p: M, q: M): M => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]
]
/** An SVG transform list as a matrix (translate, rotate and scale only). */
function matrix (transform: string): M {
  let m: M = [1, 0, 0, 1, 0, 0]
  for (const [, fn, args] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const a = args.split(/[ ,]+/).map(Number)
    const rad = (a[0] ?? 0) * Math.PI / 180
    const step: M = fn === 'translate' ? [1, 0, 0, 1, a[0], a[1] ?? 0]
      : fn === 'scale' ? [a[0], 0, 0, a[1] ?? a[0], 0, 0]
        : fn === 'rotate' ? [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0]
          : (() => { throw new Error(fn) })()
    m = mul(m, step)
  }
  return m
}
/** Where a point of the image's own frame lands in OFP coordinates (inside the flipped group, so y is up). */
function toOfp (svg: string, p: [number, number]): [number, number] {
  const t = attrs(drawn(svg, 'img'), 'transform')[0]
  const m = matrix(t)
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]
}

test('a 2 × 1 image of a PNG with a red top row: upright at rotation 0, its top to the east at rotation 90', () => {
  // In the image's own frame y runs down: the top row is drawn from y = −h/2.
  const upright = renderImages([image(`data:image/png;base64,${b64(redTop)}`)]).svg
  const top = toOfp(upright, [0, -0.5])
  const bottom = toOfp(upright, [0, 0.5])
  assert.deepEqual(top.map(v => Math.round(v * 1e9) / 1e9), [10, 5.5])
  assert.deepEqual(bottom.map(v => Math.round(v * 1e9) / 1e9), [10, 4.5])
  // Left stays left: x = −w/2 is west.
  assert.deepEqual(toOfp(upright, [-1, 0]).map(v => Math.round(v * 1e9) / 1e9), [9, 5])
  // Rotation 90 is clockwise: the top turns to face east, the left edge north.
  const turned = renderImages([image(`data:image/png;base64,${b64(redTop)}`, { rotation: 90 })]).svg
  assert.deepEqual(toOfp(turned, [0, -0.5]).map(v => Math.round(v * 1e9) / 1e9), [10.5, 5])
  assert.deepEqual(toOfp(turned, [-1, 0]).map(v => Math.round(v * 1e9) / 1e9), [10, 6])
})

test('an image goes in the images band, at the back, and grows the frame by its turned rectangle', () => {
  const { svg } = renderImages([image('missing.png', { rotation: 90 })])
  assert.match(svg, /<g data-ofp-band="images">/)
  // Turned 90°, the 2 × 1 rectangle covers x 9.5..10.5, y 4..6; plus the 0.5 margin.
  assert.match(svg, /viewBox="9 -6\.5 2 3"/)
})
