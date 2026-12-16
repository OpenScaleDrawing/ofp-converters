// The limits on what the renderer reads and draws. Each is a first guess;
// DESIGN-NOTES.md, "Limits", gives the reason for each value.

/** Largest file read, in bytes of UTF-8 (a string is measured as its UTF-8 encoding). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024

/** Most entries read from one element list; the rest are left out, in list order. */
export const MAX_ELEMENTS_PER_LIST = 20_000

/** Most points in one ring, polyline or curve; an element over it is dropped. */
export const MAX_POINTS_PER_RING = 5_000

/** Most points across the whole file; an element that would take the total past it is left out. */
export const MAX_TOTAL_POINTS = 50_000

/**
 * Most entries across the file in the arrays inside elements (holes, stair
 * segments, connections, view rules, tags, polyline and curve points).
 */
export const MAX_TOTAL_SUB_ENTRIES = 1_000_000

/** Deepest nesting of arrays and objects, counting the file itself as depth 1. */
export const MAX_DEPTH = 64

/** Most values the depth walk visits across the file (bounds a parsed object that shares sub-objects). */
export const MAX_WALK_NODES = 20_000_000

/** Largest absolute coordinate, in metres. */
export const MAX_COORDINATE = 1e6

// Draw limits: past these, the drawing is capped and the cap reported.

/** Most risers drawn in one flight. */
export const MAX_RISERS_PER_FLIGHT = 200

/** Most leaves drawn on one door or gate. */
export const MAX_DOOR_LEAVES = 8

/** Most divisions drawn on one scale bar. */
export const MAX_SCALE_BAR_DIVISIONS = 100

/** Most characters of one text drawn. */
export const MAX_TEXT_CHARACTERS = 2_000

/** Largest image drawn, in bytes once decoded, whether supplied or carried in a `data:` URL. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

/** Most image bytes, once decoded, inlined in one drawing: each distinct picture counts once, however many images show it. */
export const MAX_DRAWING_IMAGE_BYTES = 50 * 1024 * 1024
