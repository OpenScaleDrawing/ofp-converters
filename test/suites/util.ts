// The in-house utilities against their standards' published examples: RFC 8785
// (canonical JSON) and RFC 6901 (JSON pointers), and the sines and cosines that
// must be exact at multiples of 90 degrees.

import { check, fail, type Case, type SuiteContext } from '../lib/case.ts'
import { canonicalJson } from '../../src/util/jcs.ts'
import type { Json } from '../../src/util/json.ts'
import { PointerError, formatPointer, getAt, parsePointer } from '../../src/util/pointer.ts'
import { cosDeg, cosRad, mod360, roundLength, shortestDecimal, sinDeg, sinRad } from '../../src/util/round.ts'
import { cutText } from '../../src/util/bounded.ts'

// RFC 8785 section 3.2.2's example, input and output as the RFC prints them.
const RFC8785_INPUT = String.raw`{
  "numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001],
  "string": "\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/",
  "literals": [null, true, false]
}`
const RFC8785_OUTPUT = String.raw`{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}`

// Section 3.2.3's sorting example: keys sorted by UTF-16 code units.
const RFC8785_SORT_INPUT = String.raw`{
  "\u20ac": "Euro Sign",
  "\r": "Carriage Return",
  "\ufb33": "Hebrew Letter Dalet With Dagesh",
  "1": "One",
  "\ud83d\ude00": "Emoji: Grinning Face",
  "\u0080": "Control",
  "\u00f6": "Latin Small Letter O With Diaeresis"
}`
const RFC8785_SORT_OUTPUT = '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis",' +
  '"\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}'

// Appendix B: IEEE 754 doubles, by their bits, and their serialisation.
const RFC8785_NUMBERS: [string, string][] = [
  ['0000000000000000', '0'],
  ['8000000000000000', '0'],
  ['0000000000000001', '5e-324'],
  ['8000000000000001', '-5e-324'],
  ['7fefffffffffffff', '1.7976931348623157e+308'],
  ['ffefffffffffffff', '-1.7976931348623157e+308'],
  ['4340000000000000', '9007199254740992'],
  ['c340000000000000', '-9007199254740992'],
  ['4430000000000000', '295147905179352830000'],
  ['44b52d02c7e14af5', '9.999999999999997e+22'],
  ['44b52d02c7e14af6', '1e+23'],
  ['44b52d02c7e14af7', '1.0000000000000001e+23'],
  ['444b1ae4d6e2ef4e', '999999999999999700000'],
  ['444b1ae4d6e2ef4f', '999999999999999900000'],
  ['444b1ae4d6e2ef50', '1e+21'],
  ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
  ['3eb0c6f7a0b5ed8d', '0.000001'],
  ['41b3de4355555553', '333333333.3333332'],
  ['41b3de4355555554', '333333333.33333325'],
  ['41b3de4355555555', '333333333.3333333'],
  ['41b3de4355555556', '333333333.3333334'],
  ['41b3de4355555557', '333333333.33333343'],
  ['becbf647612f3696', '-0.0000033333333333333333'],
  ['43143ff3c1cb0959', '1424953923781206.2']
]
// Values the RFC says must not be serialised: NaN and Infinity.
const RFC8785_REFUSED = ['7fffffffffffffff', '7ff0000000000000']

const fromBits = (hex: string): number => Buffer.from(hex, 'hex').readDoubleBE(0)

function refuses (f: () => unknown): boolean {
  try { f() } catch { return true }
  return false
}

// RFC 6901 section 5's example document and its pointers.
const RFC6901_DOC: Json = JSON.parse(String.raw`{
  "foo": ["bar", "baz"], "": 0, "a/b": 1, "c%d": 2, "e^f": 3, "g|h": 4, "i\\j": 5, "k\"l": 6, " ": 7, "m~n": 8
}`)
const RFC6901_CASES: [string, Json][] = [
  ['', RFC6901_DOC], ['/foo', ['bar', 'baz']], ['/foo/0', 'bar'], ['/', 0], ['/a~1b', 1], ['/c%d', 2], ['/e^f', 3],
  ['/g|h', 4], ['/i\\j', 5], ['/k"l', 6], ['/ ', 7], ['/m~0n', 8]
]

export default function suite (_s: SuiteContext): Case[] {
  return [
    {
      id: 'util/jcs/rfc8785-examples',
      run (c) {
        const problems: string[] = []
        const got = canonicalJson(JSON.parse(RFC8785_INPUT))
        if (got !== RFC8785_OUTPUT) problems.push(`section 3.2.2: got ${got}`)
        const sorted = canonicalJson(JSON.parse(RFC8785_SORT_INPUT))
        if (sorted !== RFC8785_SORT_OUTPUT) problems.push(`section 3.2.3: got ${sorted}`)
        for (const [bits, want] of RFC8785_NUMBERS) {
          const s = canonicalJson(fromBits(bits))
          if (s !== want) problems.push(`${bits}: got ${s}, want ${want}`)
          c.count(1)
        }
        for (const bits of RFC8785_REFUSED) if (!refuses(() => canonicalJson(fromBits(bits)))) problems.push(`${bits} was serialised, not refused`)
        if (!refuses(() => canonicalJson('\ud800'))) problems.push('a lone surrogate was serialised, not refused')
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'util/pointer/rfc6901-escaping',
      run () {
        const problems: string[] = []
        for (const [p, want] of RFC6901_CASES) {
          const got = getAt(RFC6901_DOC, p)
          if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${JSON.stringify(p)}: got ${JSON.stringify(got)}`)
        }
        // `~1` is decoded before `~0`, so `~01` is `~1` and never `/`.
        const tokens = ['a/b', 'm~n', '~1', '~0/', '']
        const p = formatPointer(tokens)
        if (p !== '/a~1b/m~0n/~01/~00~1/') problems.push(`formatPointer gave ${p}`)
        if (JSON.stringify(parsePointer(p)) !== JSON.stringify(tokens)) problems.push(`parsePointer(${p}) gave ${JSON.stringify(parsePointer(p))}`)
        if (JSON.stringify(parsePointer('/~01')) !== '["~1"]') problems.push('"/~01" did not decode to "~1"')
        for (const bad of ['a', '/~2', '/x~']) {
          try { parsePointer(bad); problems.push(`${JSON.stringify(bad)} was accepted`) } catch (e) {
            if (!(e instanceof PointerError)) problems.push(`${JSON.stringify(bad)} threw something other than a PointerError`)
          }
        }
        // An array is entered by a decimal index only.
        if (getAt(RFC6901_DOC, '/foo/01') !== undefined || getAt(RFC6901_DOC, '/foo/-') !== undefined) problems.push('a non-index entered an array')
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'util/round/exact-trig-90',
      run () {
        const problems: string[] = []
        const SIN = [0, 1, 0, -1]
        const COS = [1, 0, -1, 0]
        for (let k = -8; k <= 8; k++) {
          const q = ((k % 4) + 4) % 4
          const deg = 90 * k
          if (sinDeg(deg) !== SIN[q] || cosDeg(deg) !== COS[q]) problems.push(`${deg}°: sin ${sinDeg(deg)}, cos ${cosDeg(deg)}`)
          const rad = k * (Math.PI / 2)
          if (sinRad(rad) !== SIN[q] || cosRad(rad) !== COS[q]) problems.push(`${k}·π/2: sin ${sinRad(rad)}, cos ${cosRad(rad)}`)
        }
        // Math.PI itself, as a stair turned by 180° stores it.
        if (sinRad(Math.PI) !== 0 || cosRad(Math.PI) !== -1) problems.push(`π: sin ${sinRad(Math.PI)}, cos ${cosRad(Math.PI)}`)
        // Anything else is the ordinary function.
        check(Math.abs(sinDeg(30) - 0.5) < 1e-15 && sinRad(1) === Math.sin(1) && cosDeg(45) === Math.cos(45 * Math.PI / 180), 'a non-multiple of 90° is not the ordinary sine or cosine')
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      id: 'util/round/mod360',
      run () {
        // Always in [0, 360): a tiny negative angle plus 360 is 360 in floating
        // point, and -0 is 0.
        const cases: [number, number][] = [[-1e-17, 0], [-0, 0], [360, 0], [-360, 0], [720, 0], [-90, 270], [450, 90], [359.5, 359.5]]
        const problems: string[] = []
        for (const [x, want] of cases) {
          const got = mod360(x)
          if (!Object.is(got, want)) problems.push(`mod360(${Object.is(x, -0) ? '-0' : x}) gave ${Object.is(got, -0) ? '-0' : got}`)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // The shortest decimal is the one with the fewest decimal places, so a
      // subtraction that should give 0 gives 0, not its noise (0.15000000000000002 -
      // 0.15 is 2.8e-17, and 2.8e-17 to one significant digit is still 3e-17). A
      // value too small for 17 places keeps its significant digits.
      id: 'util/round/shortest-decimal',
      run () {
        const near = (want: number) => (c: number): boolean => roundLength(c) === roundLength(want)
        const cases: [string, number, (c: number) => boolean, number][] = [
          ['noise where the value is 0', 0.15000000000000002 - 0.15, near(0), 0],
          ['negative noise where the value is 0', 0.15 - 0.15000000000000002, near(0), 0],
          ['0.92 + 0.03', 0.92 + 0.03, near(0.95), 0.95],
          ['0.3 - 0.2', 0.3 - 0.2, near(0.1), 0.1],
          ['a whole number', 2.0000000000000004, near(2), 2],
          // 17 places give 0 here, so its significant digits find it.
          ['3.2000000000000003e-20 for 3.2e-20', 3.2000000000000003e-20, c => c === 3.2e-20, 3.2e-20]
        ]
        const problems: string[] = []
        for (const [what, first, ok, want] of cases) {
          const got = shortestDecimal(first, ok)
          if (!Object.is(got, want)) problems.push(`${what}: ${Object.is(got, -0) ? '-0' : got}, expected ${want}`)
        }
        if (problems.length) fail(problems.join(' | '))
      }
    },
    {
      // A problem a refusal names is cut after 300 characters, counted as code points, never
      // between a character and the accents on it, and not at all where what it would leave
      // out is no longer than the note that says so.
      id: 'util/bounded/cut-text',
      run (c) {
        const x = (n: number): string => 'x'.repeat(n)
        const cases: [string, string, string][] = [
          ['300 characters', x(300), x(300)],
          ['400 characters', x(400), `${x(300)}... (100 more characters)`],
          ['301 characters, one left out', x(301), x(301)],
          ['324 characters, 24 left out, as long as the note', x(324), x(324)],
          ['325 characters, 25 left out', x(325), `${x(300)}... (25 more characters)`],
          ['an emoji, two code units, as one character', `${x(299)}\u{1F600}${x(100)}`, `${x(299)}\u{1F600}... (100 more characters)`],
          ['an emoji and two characters after 299', `${x(299)}\u{1F600}yy`, `${x(299)}\u{1F600}yy`],
          ['30 emoji left out, counted as 30', `${x(300)}${'\u{1F600}'.repeat(30)}`, `${x(300)}... (30 more characters)`],
          ['an accent kept with its letter', `${x(299)}e\u0301${x(100)}`, `${x(299)}... (102 more characters)`]
        ]
        for (const [what, s, want] of cases) {
          const got = cutText(s)
          check(got === want, `${what}: ${JSON.stringify(got.slice(-40))}, ${got.length} code units`)
          c.count(1)
        }
      }
    }
  ]
}
