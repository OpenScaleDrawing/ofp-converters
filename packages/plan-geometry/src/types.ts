import type { Vec2 } from './vec.ts'

/** Which end of a wall. */
export type WallEndName = 'start' | 'end'

/**
 * A join from one end of a wall to another wall, as OpenFloorPlan states it:
 * with `toEnd` a corner, without it a T-junction (this end meets the other
 * wall part-way along). A connection stated on either wall applies to both.
 */
export interface ConnectionInput {
  readonly at: WallEndName
  /** The id of the other wall (or of a separator, which leaves the end square). */
  readonly to: string
  readonly toEnd?: WallEndName
}

/** One wall's reference line and widths, in metres. */
export interface WallInput {
  readonly id: string
  readonly start: Vec2
  readonly end: Vec2
  /** Width from the reference line to the left face, walking from start to end. */
  readonly leftWidth: number
  /** Width from the reference line to the right face. */
  readonly rightWidth: number
  /**
   * Whether the wall is drawn with a fill on this plan. A neighbour's edge
   * counts as shared only with a filled wall. Pass false for an open wall
   * (outlined, not filled) and for a wall hidden in the view, which still
   * takes part in joins. Default true.
   */
  readonly filled?: boolean
  readonly connections?: readonly ConnectionInput[]
}

/** An opening's gap in a wall. */
export interface GapInput {
  readonly id: string
  /** The id of the wall it cuts. */
  readonly wall: string
  /** Distance of the gap's centre from the wall's `start`, along the wall, in metres. */
  readonly centre: number
  /** The gap's width along the wall, in metres. */
  readonly width: number
}

/** Everything drawn on one plan. */
export interface PlanInput {
  readonly walls: readonly WallInput[]
  /** Ids of the separators on the plan, so that a connection to one is recognised. */
  readonly separators?: readonly string[]
  readonly gaps?: readonly GapInput[]
}

/** One edge of a ring, or a piece of one, with the wall it is shared with. */
export interface RingEdge {
  readonly from: Vec2
  readonly to: Vec2
  /**
   * The id of the filled wall this piece lies along, so it is not stroked;
   * null when the piece is exposed (a face, a free end, a gap's jamb, or a
   * join with a wall that has no fill).
   */
  readonly sharedWith: string | null
}

/** A simple polygon, counter-clockwise (y up). */
export interface Ring {
  /** The vertices. The first is the one least far along the wall from its start (ties: the rightmost). */
  readonly points: readonly Vec2[]
  /** The boundary from points[0] round to points[0], split wherever what it is shared with changes. */
  readonly edges: readonly RingEdge[]
}

/** A face's two ends, the one nearer the wall's start first; "none" when the face has no extent. */
export type FaceEnds = readonly [Vec2, Vec2] | 'none'

/**
 * What a wall became:
 * - `polygon`: fill `rings` (none, when gaps remove all of it);
 * - `line`: zero total width, draw `lines`;
 * - `dropped`: nothing to draw; a note says why.
 */
export type WallStatus = 'polygon' | 'line' | 'dropped'

/** One wall's geometry. */
export interface WallGeometry {
  readonly id: string
  readonly status: WallStatus
  readonly rings: readonly Ring[]
  /** For a zero-width wall: its line, joined, with the gaps cut out. */
  readonly lines: ReadonlyArray<readonly [Vec2, Vec2]>
  /** The joined faces' ends, for dimensions measured to a face. Unaffected by gaps. */
  readonly faceEnds: { readonly left: FaceEnds, readonly right: FaceEnds }
}

/** Where an opening sits: its gap's centre on the reference line, and the wall's widths there. */
export interface GapFrame {
  readonly id: string
  readonly wall: string
  readonly centre: Vec2
  /** Unit vector along the wall, from start to end. */
  readonly direction: Vec2
  readonly leftWidth: number
  readonly rightWidth: number
}

/**
 * Codes for what the geometry noticed. Stable: a caller may match on them.
 * - `invalid-wall`: a coordinate or width not finite, or a width below 0; dropped.
 * - `duplicate-id`: a second wall with an id already seen; dropped.
 * - `zero-length-wall`: start and end within 1e-9 m; dropped, and left out of joins.
 * - `zero-width-wall`: both widths 0; drawn as its line.
 * - `connection-target-missing`: a connection to a wall not on this plan; ignored.
 * - `connection-to-separator`: the end is left square.
 * - `connection-to-self`: ignored.
 * - `connection-conflict`: an end with a corner and a T, or two Ts; the corner (or the first T) is kept.
 * - `link-too-far`: linked ends further apart than max(the thicker wall's thickness, 0.01 m); not joined.
 * - `end-moved`: a joined end moved more than 1e-6 m to its joint's point.
 * - `same-direction`: two walls leave a joint in the same direction; the later one's end is left square.
 * - `wall-twice-at-joint`: both ends of one wall at one joint; both left square.
 * - `t-parallel`: a T whose joining wall is within 3° of parallel to the other; the end is left square.
 * - `t-toward-wall`: a T whose joining wall runs toward the other wall; the end is left square.
 * - `wall-empty`: the wall's end regions leave nothing; dropped.
 * - `gap-wall-missing`: a gap on a wall not on this plan, or one with no direction; ignored.
 * - `gap-invalid`: a gap whose centre or width is not finite, or whose width is not above 0; ignored.
 * - `gap-past-wall-end`: a gap running past an end of the wall's reference line; cut as given.
 * - `gap-into-join`: a gap running into a joined end; cut as given.
 */
export type NoteCode =
  | 'invalid-wall'
  | 'duplicate-id'
  | 'zero-length-wall'
  | 'zero-width-wall'
  | 'connection-target-missing'
  | 'connection-to-separator'
  | 'connection-to-self'
  | 'connection-conflict'
  | 'link-too-far'
  | 'end-moved'
  | 'same-direction'
  | 'wall-twice-at-joint'
  | 't-parallel'
  | 't-toward-wall'
  | 'wall-empty'
  | 'gap-wall-missing'
  | 'gap-invalid'
  | 'gap-past-wall-end'
  | 'gap-into-join'

/** Something the geometry noticed, for the caller's report. */
export interface Note {
  readonly code: NoteCode
  /** The wall it concerns, if any. */
  readonly wall?: string
  /** The other wall or separator, if any. */
  readonly other?: string
  /** The gap it concerns, if any. */
  readonly gap?: string
  /** A sentence for a person. Not stable; match on `code`. */
  readonly message: string
}

/** The geometry of one plan: walls in input order, gap frames in input order, and notes. */
export interface PlanGeometry {
  readonly walls: readonly WallGeometry[]
  readonly gaps: readonly GapFrame[]
  readonly notes: readonly Note[]
}
