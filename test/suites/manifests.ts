// Every fixture root's files match its manifest. The pinned OFP package's
// manifest is checked from the step that installs the package.

import { type Case, type SuiteContext } from '../lib/case.ts'
import { checkManifest, type ManifestRoot } from '../lib/manifest.ts'
import { loadRequiredInputs } from '../lib/registry.ts'

const LOCAL_ROOTS: ManifestRoot[] = ['simpledraw/samples', 'simpledraw/forward', 'import', 'stage2', 'llm']

export default function suite (s: SuiteContext): Case[] {
  return LOCAL_ROOTS.map(root => ({
    id: `manifest/${root}`,
    run (c) {
      c.count(checkManifest(s.root, root, loadRequiredInputs(s.root)))
    }
  }))
}
