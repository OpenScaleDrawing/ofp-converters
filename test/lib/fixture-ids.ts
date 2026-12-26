// Every fixture and sample the registry must hold checks for, by id.

const stage2 = (...ns: string[]): string[] => ns.map(n => `stage2-${n}`)

export const IMPORT_FIXTURES: Record<string, string[]> = {
  'OFP examples': ['ofp-example-01', 'ofp-example-02', 'ofp-example-03', 'ofp-example-04'],
  conformance: [
    'reject-missing-version', 'repair-dangling-default-view', 'repair-dangling-wall', 'repair-duplicate-id',
    'repair-element-missing-property', 'repair-id-characters', 'repair-stair-from-not-landing',
    'repair-two-layer-tags', 'repair-two-status-tags', 'repair-unknown-enum'
  ].map(s => `conformance-${s}`),
  'hand-written faults': [
    'fault-duplicate-ids', 'fault-id-with-space', 'fault-ring-repeats-first-point', 'fault-opening-on-separator',
    'fault-label-missing-target-derived', 'fault-label-missing-target-no-derived', 'fault-unknown-opening-kind',
    'fault-unknown-operation', 'fault-unknown-shape-kind', 'fault-unknown-segment-type', 'fault-doorway-with-sill',
    'fault-window-head-above-wall', 'fault-fixed-height-item', 'fault-units-no-worktop', 'fault-north-angle-no-compass',
    'fault-empty-file', 'fault-thickness-walls', 'reject-not-json', 'reject-json-array', 'reject-no-version'
  ],
  'faults OFP does not name': [
    'unnamed-floor-opening-equal-points', 'unnamed-area-self-crossing', 'unnamed-room-polygon-self-crossing',
    'unnamed-hosted-item-with-position', 'unnamed-hosted-item-with-level', 'unnamed-label-position-and-attachment',
    'unnamed-opening-with-level', 'unnamed-stair-with-level', 'unnamed-doorway-with-hinge-end',
    'unnamed-window-with-leaf-construction', 'unnamed-wall-level-no-levels', 'unnamed-millimetres',
    'unnamed-walls-as-object', 'unnamed-list-null-and-no-id', 'unnamed-status-tags-and-free-tag'
  ],
  extensions: ['r25-sample-09-unstripped', 'r25-we7-copied-header-and-view', 'r25-sample-29-renamed', 'r25-sample-29-no-canvas-view', 'copied-element'],
  'residue validation': ['residue-bad-point-id', 'residue-unset-font-size', 'elements-bad-text-id', 'elements-point-no-x', 'elements-id-clash', 'order-bad-key'],
  'canvas view': ['canvas-view-no-bounds', 'canvas-view-off-centre', 'canvas-view-rotated', 'canvas-view-not-rectangle', 'canvas-view-over-5000'],
  arrangement: [
    'we7', 'levels-default-offsets', 'levels-apart', 'levels-out-of-order', 'twist-closed-loop', 'twist-open-chain',
    'twist-fixed-free-a', 'twist-fixed-free-b', 'twist-residue-reads-wall', 't-short-005-a', 't-short-005-b',
    't-overshoot-005-a', 't-overshoot-005-b', 't-short-06-a', 't-short-06-b', 'corner-015-door-a', 'corner-015-door-b',
    'corner-06-a', 'corner-06-b', 'point-share-5e-7', 'point-join-1e-5', 'zero-length-wall', 'zero-length-separator',
    'separator-at-corner', 'far-from-origin', 'larger-than-5000', 'canvas-whole-number', 'connection-moved',
    'levels-upper-attached'
  ],
  // Cases no SimpleDraw file can build: a landing within or outside the
  // stair-pattern tolerance of the flight before it.
  'stair pattern': ['stair-pattern-00005', 'stair-pattern-005'],
  'stage 2, stripped': stage2(...Array.from({ length: 37 }, (_, i) => String(i + 1).padStart(2, '0'))),
  'kinds beyond the core': [
    'free-dimensions-and-polylines', 'wall-endings-edited', 'curves-foreign', 'shapes-foreign', 'areas-foreign', 'annotations-foreign',
    'images-foreign', 'stairs-foreign', 'separator-dimension'
  ],
  'LLM-written': [
    'llm-cc-beverley-hills-8-61', 'llm-cc0-30by35-home-plan', 'llm-cc0-gosschalk-house-sketch',
    'llm-pd-sample-floorplan', 'llm-cc-tva-rum-och-kok-1970', 'llm-own-sketch-2'
  ]
}

export const IMPORT_FIXTURE_COUNT = 148
export const REJECTION_FIXTURES = ['conformance-reject-missing-version', 'reject-not-json', 'reject-json-array', 'reject-no-version']

export const FORWARD_FIXTURES: string[] = [
  'free-point', 'head-to-head-corner', 'zero-length-wall-fresh-points-door', 'zero-length-wall-shared-end',
  'order-injection-points', 'p20-internal-015', 'p20-external-016', 'mitre-fallback-both-square',
  'mitre-fallback-one-square', 'window-right-face-thin-wall', 'window-right-face-reversed-external',
  'imperial-door-window-no-height', 'arch-wider-than-tall', 'arch-at-2-4', 'window-head-2-6',
  'overhanging-door-undocumented-key', 'sofa-sparkle', 'worktop-run-0004', 'worktop-run-001', 'texts',
  'attachment-dropped-on-load', 'sample-12-without-oblong', 'one-riser-part', 'stair-no-treads',
  'stair-pattern-00005', 'stair-pattern-005', 'chaining-0005', 'chaining-002', 'riser-equality-1e-6',
  'text-on-stair', 'overlap-touching', 'overlap-1mm', 'wall-folded-inside-neighbour', 'door-on-plain-line',
  'bow-tie-chain', 'two-line-loop', 'plain-lines-head-to-head', 'chain-breaks', 'chain-uneven-sides',
  'plain-line-zero-length', 'plain-line-dimensions', 'wall-endings', 'curve-knots', 'curve-uneven-sides',
  'v1-circle-no-outline-position', 'outline-collapses', 'texts-on-shapes', 'arc-whole-turns', 'shape-tokens',
  'shape-tokens-imperial', 'order-shapes', 'grid-no-inner-lines', 'annotation-defaults', 'scale-bar-units',
  'image-no-image-id', 'image-fits', 'image-odd-id', 'legacy-ellipses', 'older-measurement-fields',
  'item-gaps', 'unknown-kinds'
]

export const FORWARD_FIXTURE_COUNT = 61

// Every sample, by its two-digit number.
export const SAMPLE_NUMBERS: string[] = Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, '0'))
