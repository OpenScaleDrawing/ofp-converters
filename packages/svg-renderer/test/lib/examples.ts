import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/** The text of an example file from the pinned OpenFloorPlan package, e.g. "01-single-room.json". */
export function exampleText (name: string): string {
  return fs.readFileSync(require.resolve(`openfloorplan-spec/examples/${name}`), 'utf8')
}
