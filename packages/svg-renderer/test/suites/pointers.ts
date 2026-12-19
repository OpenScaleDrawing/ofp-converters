// The pointer table against the pinned schema: every pointer resolves, every
// property the schema declares for each kind (nested ones and those inside
// if/then branches included) is listed at the pointer that declares it, and
// every enum property, and only those, says how an unknown value is read.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChecks } from 'openfloorplan-spec/checks-core'
import schema from 'openfloorplan-spec/schema' with { type: 'json' }
import { LIST_KIND, POINTERS, type Kind } from '../../src/read/pointers.ts'

type Node = Record<string, unknown>

function at (pointer: string): Node {
  let node: unknown = schema
  for (const t of pointer === '' ? [] : pointer.slice(1).split('/')) node = (node as Node)[t]
  if (node === null || typeof node !== 'object') throw new Error(`nothing at ${pointer}`)
  return node as Node
}

function refTarget (node: Node): string | undefined {
  return typeof node.$ref === 'string' ? (node.$ref as string).replace(/^#/, '') : undefined
}

function resolved (pointer: string): string {
  let p = pointer
  for (let ref = refTarget(at(p)); ref !== undefined; ref = refTarget(at(p))) p = ref
  return p
}

type When = string | undefined

function whenOf (ifNode: unknown): When {
  if (!ifNode || typeof ifNode !== 'object') return undefined
  const props = (ifNode as Node).properties as Record<string, Node> | undefined
  if (!props) return undefined
  const [key, cond] = Object.entries(props)[0] ?? []
  if (!key || !cond) return undefined
  const values = 'const' in cond ? [cond.const] : (cond.enum as unknown[] | undefined)
  return values ? `${key}=${values.join(',')}` : undefined
}

// Every property declared for an object described by the schema at `pointer`.
function walkObject (pointer: string, prefix: string, when: When, out: Map<string, string>, skipItems: boolean): void {
  const node = at(pointer)
  const ref = refTarget(node)
  if (ref !== undefined) walkObject(ref, prefix, when, out, skipItems)
  const props = node.properties as Record<string, unknown> | undefined
  for (const k of Object.keys(props ?? {})) {
    const path = prefix ? `${prefix}.${k}` : k
    const propPointer = `${pointer}/properties/${k}`
    out.set(`${path}|${when ?? ''}`, propPointer)
    if (!skipItems) walkValue(propPointer, path, when, out)
  }
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    const members = node[key] as unknown[] | undefined
    members?.forEach((_, i) => walkObject(`${pointer}/${key}/${i}`, prefix, when, out, skipItems))
  }
  if (node.then) walkObject(`${pointer}/then`, prefix, whenOf(node.if) ?? when, out, skipItems)
}

// The sub-objects of a property's value: its own properties, and its array entries' properties.
function walkValue (pointer: string, path: string, when: When, out: Map<string, string>): void {
  const target = resolved(pointer)
  walkObject(target, path, undefined, out, false)
  const node = at(target)
  if (node.items && typeof node.items === 'object') {
    const itemsPointer = `${target}/items`
    const item = at(resolved(itemsPointer))
    if (item.properties) {
      out.set(`${path}[]|${when ?? ''}`, itemsPointer)
      walkObject(itemsPointer, `${path}[]`, undefined, out, false)
    }
  }
}

const ROOTS: Record<Kind, string> = {
  file: '',
  ...Object.fromEntries(Object.values(LIST_KIND).map(k => [k, `/$defs/${k}`]))
} as Record<Kind, string>

function declared (kind: Kind): Map<string, string> {
  const out = new Map<string, string>()
  // The file's lists are their own kinds: their entries are not walked here.
  walkObject(ROOTS[kind], '', undefined, out, false)
  if (kind === 'file') {
    for (const key of [...out.keys()]) {
      const path = key.split('|')[0]
      const top = path.split(/[.[]/)[0]
      if (top in LIST_KIND && path !== top) out.delete(key)
    }
  }
  return out
}

function listed (kind: Kind): Map<string, string> {
  const out = new Map<string, string>()
  for (const e of POINTERS[kind]) {
    const key = `${e.path}|${e.when ? `${e.when.key}=${e.when.values.join(',')}` : ''}`
    assert.ok(!out.has(key), `${kind}: ${key} is listed twice`)
    out.set(key, e.pointer)
  }
  return out
}

const checks = createChecks(schema)

for (const kind of Object.keys(ROOTS) as Kind[]) {
  test(`every pointer for ${kind} resolves`, () => {
    for (const e of POINTERS[kind]) assert.doesNotThrow(() => checks.compileAt(e.pointer), `${kind}.${e.path}: ${e.pointer}`)
  })

  test(`every property the schema declares for ${kind} is listed, at the pointer that declares it`, () => {
    const fromSchema = declared(kind)
    const fromTable = listed(kind)
    assert.ok(fromSchema.size > 0)
    assert.deepEqual([...fromTable.entries()].sort(), [...fromSchema.entries()].sort())
  })

  test(`every enum property of ${kind}, and only those, says how an unknown value is read`, () => {
    for (const e of POINTERS[kind]) {
      const isEnum = 'enum' in at(resolved(e.pointer))
      assert.equal(e.unknown !== undefined, isEnum, `${kind}.${e.path}`)
    }
  })
}
