export const version: string = '0.0.0'

/** A point or a direction in plan coordinates, in metres. */
export type Vec2 = readonly [number, number]

/** The distance between two points. */
export function distance (a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1])
}
