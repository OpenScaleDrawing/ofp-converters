// OFP's key order: an object's keys in the order the pinned schema lists its
// properties (an `allOf`'s members in turn), then any others in their own order.
// Readers ignore key order; writing it fixed makes the converter's output stable
// and easy to read.

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isJsonObject, type Json, type JsonObject } from '../util/json.ts'

type Schema = { [k: string]: unknown }

let schema: Schema | undefined
function rootSchema (): Schema {
  if (!schema) schema = JSON.parse(fs.readFileSync(fileURLToPath(import.meta.resolve('openfloorplan-spec/schema')), 'utf8')) as Schema
  return schema
}

const isSchema = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v)

function resolve (node: unknown): Schema | undefined {
  if (!isSchema(node)) return undefined
  const ref = node.$ref
  if (typeof ref !== 'string') return node
  if (!ref.startsWith('#/')) return undefined
  let at: unknown = rootSchema()
  for (const t of ref.slice(2).split('/')) at = isSchema(at) ? at[t] : undefined
  return resolve(at)
}

// Each property's schema, in the order the node lists them.
function properties (node: Schema | undefined): Map<string, unknown> {
  const out = new Map<string, unknown>()
  if (!node) return out
  if (isSchema(node.properties)) for (const [k, v] of Object.entries(node.properties)) if (!out.has(k)) out.set(k, v)
  if (Array.isArray(node.allOf)) {
    for (const m of node.allOf) for (const [k, v] of properties(resolve(m))) if (!out.has(k)) out.set(k, v)
  }
  return out
}

function ordered (value: Json, node: Schema | undefined): Json {
  if (Array.isArray(value)) {
    const items = node ? resolve(node.items) : undefined
    return value.map(v => ordered(v, items))
  }
  if (!isJsonObject(value)) return value
  const props = properties(node)
  const out: JsonObject = {}
  for (const [k, s] of props) if (Object.hasOwn(value, k)) out[k] = ordered(value[k], resolve(s))
  for (const k of Object.keys(value)) if (!props.has(k)) out[k] = value[k]
  return out
}

// A copy of an OFP document with every object's keys in the schema's order.
export function inSchemaOrder (doc: JsonObject): JsonObject {
  return ordered(doc, rootSchema()) as JsonObject
}
