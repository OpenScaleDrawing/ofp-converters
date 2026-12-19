// Every fixture this build registers, by id, with the step each forward fixture
// comes into scope. The registry must hold exactly these; a fixture found to be
// needed later is added as a new check, never by renaming or dropping one here.

export const IMPORT_FIXTURES: Record<string, string[]> = {
  'OFP examples': ['ofp-example-01', 'ofp-example-02', 'ofp-example-03'],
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
  'stage 2, stripped': ['01', '02', '03', '04', '06', '07', '08', '09', '10', '12', '13', '15', '16', '17', '29', '32', '34', '35', '36'].map(n => `stage2-${n}`),
  'LLM-written': [
    'llm-cc-beverley-hills-8-61', 'llm-cc0-30by35-home-plan', 'llm-cc0-gosschalk-house-sketch',
    'llm-pd-sample-floorplan', 'llm-cc-tva-rum-och-kok-1970', 'llm-own-sketch-2'
  ]
}

export const IMPORT_FIXTURE_COUNT = 120
export const REJECTION_FIXTURES = ['conformance-reject-missing-version', 'reject-not-json', 'reject-json-array', 'reject-no-version']

export const FORWARD_FIXTURES: Record<number, string[]> = {
  5: ['free-point'],
  6: [
    'head-to-head-corner', 'zero-length-wall-fresh-points-door', 'zero-length-wall-shared-end', 'order-injection-points',
    'p20-internal-015', 'p20-external-016', 'mitre-fallback-both-square', 'mitre-fallback-one-square'
  ],
  7: [
    'window-right-face-thin-wall', 'window-right-face-reversed-external', 'imperial-door-window-no-height',
    'arch-wider-than-tall', 'arch-at-2-4', 'window-head-2-6', 'overhanging-door-undocumented-key'
  ],
  8: ['sofa-sparkle', 'worktop-run-0004', 'worktop-run-001'],
  9: ['texts', 'attachment-dropped-on-load'],
  10: [
    'sample-12-without-oblong', 'one-riser-part', 'stair-no-treads', 'stair-pattern-00005', 'stair-pattern-005',
    'chaining-0005', 'chaining-002', 'riser-equality-1e-6', 'text-on-stair'
  ],
  11: ['overlap-touching', 'overlap-1mm'],
  15: ['wall-folded-inside-neighbour']
}

export const FORWARD_FIXTURE_COUNT = 33

// The samples the core build converts whole, with the step at which each becomes
// whole (before per-check floors).
export const CORE_SAMPLE_STEPS: Record<string, number> = {
  '01': 6, '02': 6, '03': 6, '04': 6,
  '06': 7, '07': 7, '08': 7, '09': 7, '10': 7,
  13: 8, 15: 8, 17: 8,
  32: 10, 38: 10,
  29: 11, 36: 11,
  34: 4, 35: 4
}
