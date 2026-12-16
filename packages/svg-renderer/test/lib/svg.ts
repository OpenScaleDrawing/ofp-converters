// Reading the renderer's SVG in tests: an element's groups by data-ofp-id, a
// band's content, attributes and path points. Written against the writer's
// fixed output form (double-quoted attributes, no whitespace between tags),
// not by sharing its code.

/** The text of every element starting with `<tag` whose start tag matches `attr`, children included, in document order. */
function elementsWith (svg: string, tag: string, attr: string): string[] {
  const out: string[] = []
  const open = `<${tag} ${attr}`
  let from = 0
  for (;;) {
    const i = svg.indexOf(open, from)
    if (i < 0) return out
    out.push(wholeElement(svg, i, tag))
    from = i + 1
  }
}

/** The element starting at i, through its matching end tag. */
function wholeElement (svg: string, i: number, tag: string): string {
  const startEnd = svg.indexOf('>', i)
  if (svg[startEnd - 1] === '/') return svg.slice(i, startEnd + 1)
  let depth = 1
  let j = startEnd + 1
  const re = new RegExp(`<(/?)${tag}[ >/]`, 'g')
  re.lastIndex = j
  for (;;) {
    const m = re.exec(svg)
    if (!m) throw new Error(`no end tag for the element at ${i}`)
    const close = svg.indexOf('>', m.index)
    if (m[1] === '/') depth--
    else if (svg[close - 1] !== '/') depth++
    j = close + 1
    if (depth === 0) return svg.slice(i, j)
    re.lastIndex = j
  }
}

/** Every group drawn for an element id. */
export function groups (svg: string, id: string): string[] {
  return elementsWith(svg, 'g', `data-ofp-id="${escape(id)}"`)
}

/**
 * What is drawn for an id, other than added text (a room's name, an item's
 * label): its group, or for a wall its fill group and then its outline group,
 * joined in document order.
 */
export function drawn (svg: string, id: string): string {
  const gs = groups(svg, id).filter(g => !/^<g data-ofp-id="[^"]*" data-ofp-text=/.test(g))
  const outlines = gs.filter(g => /^<g data-ofp-id="[^"]*" data-ofp-part="outline"/.test(g))
  if (gs.length - outlines.length > 1 || outlines.length > 1 || gs.length === 0) throw new Error(`${gs.length} drawn groups for ${id}`)
  return gs.join('')
}

/** A band's group, or undefined if the band is empty. */
export function band (svg: string, name: string): string | undefined {
  return elementsWith(svg, 'g', `data-ofp-band="${name}"`)[0]
}

/** The values of an attribute on every element in a piece of SVG, in order. */
export function attrs (svg: string, name: string): string[] {
  return [...svg.matchAll(new RegExp(` ${name}="([^"]*)"`, 'g'))].map(m => m[1])
}

/** The text of every <text> element. */
export function texts (svg: string): string[] {
  return [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1])
}

/** The rings of path data made only of M, L and Z: one list of points per M. */
export function pathPoints (d: string): number[][][] {
  if (/[^MLZ0-9 .-]/.test(d)) throw new Error(`not a polyline path: ${d}`)
  return d.split('M').filter(Boolean).map(part => part.replace('Z', '').split('L').map(p => p.trim().split(' ').map(Number)))
}

/** The area of a ring, unsigned. */
export function ringArea (ring: number[][]): number {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return Math.abs(a / 2)
}

function escape (s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
}
