// An OFP element's residue, as tests read it.

import { isJsonObject, type Json, type JsonObject } from '../../src/util/json.ts'

export interface TestResidue { fp: string, ids?: string[], set?: Record<string, Json>, unset?: string[], picture?: string }

export function residue (el: JsonObject): TestResidue | undefined {
  const ext = isJsonObject(el.extensions) ? el.extensions.simpledraw : undefined
  return isJsonObject(ext) && typeof ext.fp === 'string' ? ext as unknown as TestResidue : undefined
}
