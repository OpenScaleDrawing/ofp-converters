// Rounding, and sines and cosines that are exact at multiples of 90 degrees.

// Math.round(x * 10^places) / 10^places. Math.round sees the double nearest to
// the product, not the decimal, so a decimal half-way value goes up (towards
// +infinity) only when the product is exactly n + 0.5, as for 0.12345 (0.1235)
// and -0.00125 (-0.0012); otherwise it may go either way (0.00015 gives 0.0001).
// The result is never -0.
export function roundTo (x: number, places: number): number {
  const f = 10 ** places
  const r = Math.round(x * f) / f
  return r === 0 ? 0 : r
}

// OFP's writer precision: lengths to 0.0001 m, angles to 0.001 degrees.
export const roundLength = (x: number): number => roundTo(x, 4)
export const roundAngle = (x: number): number => roundTo(x, 3)

// x modulo 360, in [0, 360).
export function mod360 (x: number): number {
  const r = x % 360
  const m = r < 0 ? r + 360 : r
  // -0 % 360 is -0, and a tiny negative r can round up to 360.
  return m === 0 || m === 360 ? 0 : m
}

// The quadrant k (0 to 3) when q is an exact whole number of quarter turns.
function quadrant (q: number): number | undefined {
  if (!Number.isInteger(q)) return undefined
  return ((q % 4) + 4) % 4
}

const SIN = [0, 1, 0, -1]
const COS = [1, 0, -1, 0]

// sin and cos of an angle in degrees, exact (0, 1 or -1) at multiples of 90.
export function sinDeg (deg: number): number {
  const k = quadrant(deg / 90)
  return k === undefined ? Math.sin(deg * Math.PI / 180) : SIN[k]
}

export function cosDeg (deg: number): number {
  const k = quadrant(deg / 90)
  return k === undefined ? Math.cos(deg * Math.PI / 180) : COS[k]
}

// sin and cos of an angle in radians, exact when it is a whole number of
// Math.PI / 2 (so Math.PI itself gives sin 0, not 1.2e-16).
export function sinRad (rad: number): number {
  const k = quadrant(rad / (Math.PI / 2))
  return k === undefined ? Math.sin(rad) : SIN[k]
}

export function cosRad (rad: number): number {
  const k = quadrant(rad / (Math.PI / 2))
  return k === undefined ? Math.cos(rad) : COS[k]
}

// The shortest decimal `c` for which `ok(c)` holds: `first` to the fewest decimal
// places (0 to 17), else, for a value too small for 17 places, to the fewest
// significant digits; `first` itself if none does. A value rebuilt by arithmetic
// that is not exact in binary (0.92 + 0.03 is 0.9500000000000001) then comes back
// as the decimal it was written from, and noise where the value is 0 (2.8e-17)
// comes back as 0. Never -0.
export function shortestDecimal (first: number, ok: (c: number) => boolean): number {
  for (let d = 0; d <= 17; d++) {
    const c = Number(first.toFixed(d))
    if (ok(c)) return c === 0 ? 0 : c
  }
  for (let p = 1; p <= 17; p++) {
    const c = Number(first.toPrecision(p))
    if (ok(c)) return c
  }
  return first
}
