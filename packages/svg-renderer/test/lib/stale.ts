// Whether a built dist is older than the source it is built from. The command
// line suite runs the built package (it imports the package by name), so a
// dist left behind by an edit would test old code and could pass.

import fs from 'node:fs'
import path from 'node:path'

function newest (dir: string): number {
  let latest = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    latest = Math.max(latest, entry.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs)
  }
  return latest
}

/** A build to check: its source folders, and the files it builds from them. */
export interface Build { sources: string[], outputs: string[] }

/** Why a build is stale (an output missing, or older than a source), or undefined when every output is newer than every source. */
export function staleBuild (build: Build): string | undefined {
  let source = 0
  let newestSource = ''
  for (const dir of build.sources) {
    const t = newest(dir)
    if (t > source) { source = t; newestSource = dir }
  }
  for (const out of build.outputs) {
    if (!fs.existsSync(out)) return `${out} is missing; run npm run build-all, or npm test, which builds first`
    if (fs.statSync(out).mtimeMs < source) return `${out} is older than ${newestSource}; run npm run build-all, or npm test, which builds first`
  }
  return undefined
}
