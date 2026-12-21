// Plane geometry on [x, y] pairs, y up.

export type Vec = readonly [number, number]

export const sub = (a: Vec, b: Vec): [number, number] => [a[0] - b[0], a[1] - b[1]]
export const add = (a: Vec, b: Vec): [number, number] => [a[0] + b[0], a[1] + b[1]]
export const scale = (a: Vec, k: number): [number, number] => [a[0] * k, a[1] * k]
export const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1]
// The z component of a × b: positive when b is anticlockwise of a.
export const cross = (a: Vec, b: Vec): number => a[0] * b[1] - a[1] * b[0]
export const length = (a: Vec): number => Math.hypot(a[0], a[1])
export const distance = (a: Vec, b: Vec): number => Math.hypot(a[0] - b[0], a[1] - b[1])

// `a` scaled to length 1; undefined for a vector of length 0.
export function unit (a: Vec): [number, number] | undefined {
  const l = length(a)
  return l > 0 ? [a[0] / l, a[1] / l] : undefined
}

// The unit normal to the left of the direction `d` (anticlockwise, y up).
export const leftOf = (d: Vec): [number, number] => [-d[1], d[0]]
