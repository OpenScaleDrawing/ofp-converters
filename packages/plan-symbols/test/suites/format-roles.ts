// Paint by role in the shared format: the checks every definition here must
// pass, each shown to pass on a definition that keeps the rules and to fail on
// one that breaks them; the guards; and the copied helpers that read paint.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultEnv, defaultParams, fineLineWidth, LINE_WIDTH_INPUTS, nominalLineWidth, type Drawn } from '../../src/format/define.ts'
import {
  effectiveSide, isRoleFill, isRoleStroke, isRoleText, partsOf,
  type LiteralPrimitive, type Primitive, type ShapePrimitive
} from '../../src/format/format.ts'
import { numbersOf } from '../../src/format/geometry.ts'
import { roundedRectAsPath, transformPrimitive } from '../../src/format/transform.ts'
import { itemPart, partByName } from '../../src/ofp/lower.ts'
import { roleShapes } from '../fixtures/format/role-shapes.ts'
import {
  definitionProblems, literalPaint, loweringProblems, marksNotDrawingOnly, outlinesWithoutSide, paramVariants, refusedSides
} from '../lib/format-checks.ts'
import { DEFINITION_USE, realDefinitions } from '../lib/definitions.ts'

const drawn = (...primitives: Primitive[]): Drawn => ({ primitives })
const square: Primitive = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], stroke: { role: 'outline', side: 'inside' } }

test('a definition painted by role only passes every check, as item, compass and scale bar', () => {
  const fixture = roleShapes.draw(defaultParams(roleShapes), defaultEnv(roleShapes))
  assert.ok(fixture.primitives.length >= 16, 'the fixture draws every kind')
  const kinds = new Set(fixture.primitives.map(p => p.kind))
  for (const k of ['line', 'polyline', 'polygon', 'arc', 'circle', 'ellipse', 'ellipseArc', 'cubic', 'roundedRect', 'path', 'text']) {
    assert.ok(kinds.has(k as Primitive['kind']), `the fixture has no ${k}`)
  }
  assert.deepEqual(definitionProblems(roleShapes, 'item', itemPart), [])
  assert.deepEqual(definitionProblems(roleShapes, 'compass', partByName({ icon: 'needle' }, 'outline')), [])
  assert.deepEqual(definitionProblems(roleShapes, 'scaleBar', partByName({}, 'block')), [])
})

test('every definition here passes every check, draws something at its defaults, and is lowered by this package', async () => {
  const found = await realDefinitions()
  assert.ok(found.length > 0, 'no definitions found')
  for (const { file, def } of found) {
    const use = DEFINITION_USE[def.type]
    assert.ok(use !== undefined, `${def.type} (${file}) is not in the table of how definitions are lowered`)
    assert.deepEqual(definitionProblems(def, use.family, use.partFor), [], `${def.type} (${file})`)
    assert.ok(def.draw(defaultParams(def), defaultEnv(def)).primitives.length > 0, `${def.type} draws nothing at its defaults`)
  }
  assert.deepEqual(Object.keys(DEFINITION_USE).sort(), found.map(f => f.def.type).sort(), 'every type in the table has a definition')
})

test('every definition here passes every check with each flag, choice, count and length changed', async () => {
  let checked = 0
  for (const { file, def } of await realDefinitions()) {
    const use = DEFINITION_USE[def.type]
    for (const params of paramVariants(def)) {
      checked++
      assert.deepEqual(definitionProblems(def, use.family, use.partFor, undefined, params), [], `${def.type} (${file}) with ${JSON.stringify(params)}`)
    }
  }
  assert.ok(checked > 100, `only ${checked} variants checked`)
})

test('literal strokes, fills and text colours are found', () => {
  const found = literalPaint(drawn(
    { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { width: 0.01, color: '#000' } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, fill: { color: '#000' } },
    { kind: 'text', text: 'A', at: { x: 0, y: 0 }, height: 0.1, align: 'center', color: '#000' },
    { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { role: 'detail' } }
  ))
  assert.deepEqual(found, ['#0 line has a literal stroke', '#1 circle has a literal fill', '#2 text has a literal colour'])
})

test('a mark that is not drawingOnly is found; one that is passes', () => {
  const line = (drawingOnly: boolean): Primitive => ({
    kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { role: 'mark' }, ...(drawingOnly ? { drawingOnly: true as const } : {})
  })
  assert.deepEqual(marksNotDrawingOnly(drawn(line(false), line(true))), ['#0 line is a mark but not drawingOnly'])
})

test('a closed outline that states no side is found; open outlines and other roles need none', () => {
  const found = outlinesWithoutSide(drawn(
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: { role: 'outline' } },
    { kind: 'roundedRect', x0: 0, y0: 0, x1: 1, y1: 1, radius: 0, stroke: { role: 'outline' } },
    { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], closed: false, stroke: { role: 'outline' } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: { role: 'detail' } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: { role: 'outline', side: 'centered' } }
  ))
  assert.deepEqual(found, ['#0 circle is a closed outline with no side', '#1 roundedRect is a closed outline with no side'])
})

test('a side asked of a cubic, an ellipse, an elliptical arc or a path with a cubic piece is found', () => {
  const inside = { role: 'outline' as const, side: 'inside' as const }
  const found = refusedSides(drawn(
    { kind: 'cubic', start: { x: 0, y: 0 }, segments: [{ c1: { x: 0, y: 1 }, c2: { x: 1, y: 1 }, to: { x: 1, y: 0 } }], stroke: inside },
    { kind: 'ellipse', center: { x: 0, y: 0 }, rx: 1, ry: 1, rotation: 0, stroke: { ...inside, side: 'outside' } },
    { kind: 'ellipseArc', center: { x: 0, y: 0 }, rx: 2, ry: 1, rotation: 0, start: 0, sweep: 1, stroke: inside },
    { kind: 'path', start: { x: 0, y: 0 }, closed: true, segments: [{ kind: 'cubic', c1: { x: 0, y: 1 }, c2: { x: 1, y: 1 }, to: { x: 1, y: 0 } }], stroke: inside },
    { kind: 'ellipse', center: { x: 0, y: 0 }, rx: 2, ry: 1, rotation: 0, stroke: { ...inside, side: 'centered' } },
    { kind: 'path', start: { x: 0, y: 0 }, closed: true, segments: [{ kind: 'line', to: { x: 1, y: 0 } }, { kind: 'line', to: { x: 0, y: 1 } }], stroke: inside }
  ))
  assert.deepEqual(found, ['#0 cubic asks for side inside', '#1 ellipse asks for side outside', '#2 ellipseArc asks for side inside', '#3 path asks for side inside'])
})

test('lowering checks find a hole other than a concentric circle, and a part that is not a PartName', () => {
  const holed = drawn(
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, fill: { role: 'ink', holes: [{ kind: 'circle', center: { x: 0.1, y: 0 }, radius: 0.5 }] } },
    { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], fill: { role: 'ink', holes: [{ kind: 'circle', center: { x: 0.2, y: 0.2 }, radius: 0.1 }] } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, fill: { role: 'ink', holes: [{ kind: 'circle', center: { x: 0, y: 0 }, radius: 0.5 }] } }
  )
  assert.deepEqual(loweringProblems(holed, 'item', itemPart), [
    '#0 circle has a hole lowering does not draw', '#1 polygon has a hole lowering does not draw'
  ])
  const badPart = () => 'notAPart' as unknown as ReturnType<typeof itemPart>
  assert.deepEqual(loweringProblems(drawn(square), 'item', badPart), ['#0 polygon lowered to part notAPart, not a PartName'])
})

test('lowering checks find a primitive with no paint, which draws nothing', () => {
  const bare: Primitive = { kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }
  assert.deepEqual(loweringProblems(drawn(bare), 'item', itemPart), ['#0 line resolves to nothing at the default paint'])
})

test('the guards tell role paint from literal paint by `role`, and `role: undefined` is literal', () => {
  assert.equal(isRoleStroke({ role: 'detail' }), true)
  assert.equal(isRoleStroke({ width: 0.01, color: '#000' }), false)
  assert.equal(isRoleStroke({ width: 0.01, color: '#000', role: undefined }), false)
  assert.equal(isRoleFill({ role: 'ink' }), true)
  assert.equal(isRoleFill({ color: '#000', role: undefined }), false)
  assert.equal(isRoleText({ role: 'label' }), true)
  assert.equal(isRoleText({ color: '#000' }), false)
})

test('the copied helpers read role paint as they read literal paint', () => {
  const circle: ShapePrimitive = { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: { role: 'outline', side: 'inside' }, fill: { role: 'ink' } }
  assert.equal(effectiveSide(circle), 'inside')
  assert.equal(effectiveSide({ kind: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stroke: { role: 'outline', side: 'inside' } }), 'centered')
  assert.deepEqual(partsOf(circle), { fill: 'fill', stroke: 'stroke' })
  const path = roundedRectAsPath({ kind: 'roundedRect', x0: 0, y0: 0, x1: 2, y1: 1, radius: 0.2, stroke: { role: 'outline', side: 'inside' } })
  assert.deepEqual(path.stroke, { role: 'outline', side: 'inside' })
})

test('a rotated, scaled role stroke with no width keeps none; a width present is scaled', () => {
  const noWidth: Primitive = { kind: 'line', from: { x: 1, y: 0 }, to: { x: 2, y: 0 }, stroke: { role: 'detail', weight: 'fine' } }
  const moved = transformPrimitive(noWidth, { rotation: 0.3, scale: 2.5, translate: { x: 1, y: 1 } })
  assert.ok(moved.kind === 'line' && moved.stroke !== undefined)
  assert.equal('width' in moved.stroke, false, 'no width appears')
  assert.deepEqual(moved.stroke, { role: 'detail', weight: 'fine' })
  const artwork = transformPrimitive({ ...noWidth, stroke: { role: 'mark', width: 0.004 } }, { rotation: 1, scale: 2.5 })
  assert.ok(artwork.kind === 'line')
  assert.equal(artwork.stroke?.width, 0.01)
  const literal: LiteralPrimitive = { kind: 'circle', center: { x: 0, y: 0 }, radius: 1, stroke: { width: 0.01, color: '#000' } }
  const scaled = transformPrimitive(literal, { scale: 3 })
  assert.ok(scaled.kind === 'circle')
  assert.equal(scaled.stroke?.width, 0.03)
  // A rounded rectangle turned off a quarter turn becomes a path, its role stroke kept.
  const turned = transformPrimitive({ kind: 'roundedRect', x0: 0, y0: 0, x1: 1, y1: 1, radius: 0.1, stroke: { role: 'outline', side: 'inside' } }, { rotation: 0.5, scale: 2 })
  assert.ok(turned.kind === 'path')
  assert.deepEqual(turned.stroke, { role: 'outline', side: 'inside' })
})

test('numbersOf lists a width and a dash scale only when present', () => {
  const line = { kind: 'line' as const, from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }
  assert.deepEqual(numbersOf({ ...line, stroke: { role: 'detail' } }), [1, 2, 3, 4])
  assert.deepEqual(numbersOf({ ...line, stroke: { role: 'mark', width: 0.5 } }), [1, 2, 3, 4, 0.5])
  assert.deepEqual(numbersOf({ ...line, stroke: { width: 0.5, color: '#000' } }), [1, 2, 3, 4, 0.5])
  assert.deepEqual(numbersOf({ ...line, stroke: { width: 0.5, color: '#000', dash: { pattern: 'dashed', scale: 2 } } }), [1, 2, 3, 4, 0.5, 2])
  assert.ok(numbersOf({ ...line, stroke: { role: 'detail', width: Number.NaN } }).some(n => Number.isNaN(n)), 'a NaN width is still seen')
})

test('the line-width inputs default to 0.01 m and read only positive finite numbers', () => {
  assert.deepEqual(LINE_WIDTH_INPUTS.map(d => [d.name, d.default]), [['nominalLineWidth', 0.01], ['fineLineWidth', 0.01]])
  assert.equal(nominalLineWidth({}), 0.01)
  assert.equal(fineLineWidth({}), 0.01)
  assert.equal(nominalLineWidth({ nominalLineWidth: 0.02 }), 0.02)
  assert.equal(fineLineWidth({ fineLineWidth: 0.003 }), 0.003)
  for (const bad of [0, -1, Number.NaN, Infinity, 'x', true]) assert.equal(nominalLineWidth({ nominalLineWidth: bad as number }), 0.01, String(bad))
})
