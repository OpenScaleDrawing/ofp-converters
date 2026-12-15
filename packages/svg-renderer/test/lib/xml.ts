// A strict check that a string is well-formed XML of the kind the writer
// produces: elements with double-quoted attributes, text, and the five
// predefined entities. Written separately from the writer, so the writer's
// output is checked by code that does not share its assumptions. Throws with
// the position of the first problem.

const NAME = '[A-Za-z_][A-Za-z0-9_.:-]*'
const START = new RegExp(`^<(${NAME})((?:\\s+${NAME}="[^"<]*")*)\\s*(/?)>`)
const END = new RegExp(`^</(${NAME})\\s*>`)
const ENTITY = /&(?:amp|lt|gt|quot|apos);/y
// Characters XML 1.0 allows.
const BAD_CHAR = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/u

function checkEntities (s: string, at: number): void {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '&') continue
    ENTITY.lastIndex = i
    if (!ENTITY.test(s)) throw new Error(`a bare & at ${at + i}`)
  }
}

/** Checks the text is one well-formed XML element; returns the names of its elements in document order. */
export function assertWellFormedXml (xml: string): string[] {
  const bad = BAD_CHAR.exec(xml)
  if (bad) throw new Error(`a character XML cannot carry at ${bad.index}`)
  const stack: string[] = []
  const names: string[] = []
  let i = 0
  let rootDone = false
  while (i < xml.length) {
    const rest = xml.slice(i)
    if (rest.startsWith('</')) {
      const m = END.exec(rest)
      if (!m) throw new Error(`a malformed end tag at ${i}`)
      if (stack.pop() !== m[1]) throw new Error(`</${m[1]}> at ${i} closes the wrong element`)
      if (stack.length === 0) rootDone = true
      i += m[0].length
    } else if (rest.startsWith('<')) {
      if (rootDone) throw new Error(`content after the root element at ${i}`)
      const m = START.exec(rest)
      if (!m) throw new Error(`a malformed start tag at ${i}`)
      const attrNames = [...m[2].matchAll(new RegExp(`(${NAME})="`, 'g'))].map(a => a[1])
      if (new Set(attrNames).size !== attrNames.length) throw new Error(`a repeated attribute at ${i}`)
      checkEntities(m[2], i)
      names.push(m[1])
      if (m[3] !== '/') stack.push(m[1])
      else if (stack.length === 0) rootDone = true
      i += m[0].length
    } else {
      const next = rest.indexOf('<')
      const textPart = next < 0 ? rest : rest.slice(0, next)
      if (stack.length === 0) throw new Error(`text outside the root element at ${i}`)
      if (textPart.includes('>')) throw new Error(`a bare > in text at ${i}`)
      checkEntities(textPart, i)
      i += textPart.length
    }
  }
  if (stack.length || !rootDone) throw new Error('the document ends inside an element')
  return names
}
