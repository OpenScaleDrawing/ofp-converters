// Every fixture root's files match its manifest. The `ofp` manifest covers the
// pinned OFP package's examples and conformance cases, read where the package is
// installed; it is checked from the step that installs the package.

import { type Case, type SuiteContext } from '../lib/case.ts'
import { checkManifest, type ManifestRoot } from '../lib/manifest.ts'
import { inOfpManifest, ofpPackageRoot } from '../lib/ofp-package.ts'
import { loadRequiredInputs } from '../lib/registry.ts'

const LOCAL_ROOTS: ManifestRoot[] = ['simpledraw/samples', 'simpledraw/forward', 'import', 'stage2', 'llm', 'packages']

export default function suite (s: SuiteContext): Case[] {
  return [
    ...LOCAL_ROOTS.map((root): Case => ({
      id: `manifest/${root}`,
      run (c) {
        c.count(checkManifest(s.root, root, loadRequiredInputs(s.root)))
      }
    })),
    {
      id: 'manifest/ofp',
      run (c) {
        c.count(checkManifest(s.root, 'ofp', loadRequiredInputs(s.root), ofpPackageRoot(), inOfpManifest))
      }
    }
  ]
}
