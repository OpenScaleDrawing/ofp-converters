/**
 * Wall geometry for a floor plan: how walls meet, the polygons they fill,
 * the gaps openings cut, and where each face ends. It takes plain wall lines,
 * not any file format's data. See DESIGN-NOTES.md for each reading of
 * OpenFloorPlan §14.5 it relies on.
 *
 * @packageDocumentation
 */

export const version: string = '0.0.0'

export type { Vec2 } from './vec.ts'
export { distance } from './vec.ts'
export type {
  ConnectionInput, FaceEnds, GapFrame, GapInput, Note, NoteCode, PlanGeometry, PlanInput, Ring, RingEdge,
  WallEndName, WallGeometry, WallInput, WallStatus
} from './types.ts'

/**
 * Computes every wall's polygon, edge flags and face ends on one plan, and
 * each gap's frame.
 *
 * Pass the walls drawn on that plan, hidden ones included (they still join;
 * mark them `filled: false`), the plan's separator ids, and the gaps of the
 * openings drawn. Never throws for input of these types: anything it cannot
 * use is left out or squared, with a note.
 *
 * Output is deterministic: the same input gives the same numbers in the same
 * order. Walls and gaps come back in input order.
 */
export { computePlanGeometry } from './walls.ts'
