// Bundles a package entry the way a browser consumer's bundler would, and
// evaluates the bundle where no Node globals exist.

import { build, transform } from 'esbuild'
import vm from 'node:vm'

/** Bundles for the browser as ESM. Rejects if anything (a node: import) cannot be resolved there. */
export async function bundleForBrowser (options: { entry: string } | { contents: string, resolveDir: string }): Promise<string> {
  const result = await build({
    ...('entry' in options
      ? { entryPoints: [options.entry] }
      : { stdin: { contents: options.contents, resolveDir: options.resolveDir, loader: 'ts' as const } }),
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
    logLevel: 'silent'
  })
  const file = result.outputFiles[0]
  if (!file) throw new Error('esbuild produced no output')
  return file.text
}

/** The names a browser page does not have, which the evaluation context must not have either. */
export const NODE_ONLY_GLOBALS = ['process', 'Buffer', 'require', 'module', 'exports', '__dirname', '__filename', 'global', 'setImmediate'] as const

/**
 * Evaluates an ESM bundle in a fresh vm context holding only the language
 * built-ins and the few browser globals listed, and returns its exports.
 */
export async function evaluateInBrowserLikeContext (esmBundle: string): Promise<Record<string, unknown>> {
  // vm has no ESM loader without a flag, so the bundle's export statement is
  // turned into a global assignment; the bundled code itself is unchanged.
  const { code } = await transform(esmBundle, { format: 'iife', globalName: '__bundle', platform: 'browser' })
  const context = vm.createContext({ console, TextEncoder, TextDecoder, URL, queueMicrotask })
  vm.runInContext(code, context, { filename: 'bundle.js' })
  for (const name of NODE_ONLY_GLOBALS) {
    if (vm.runInContext(`typeof ${name}`, context) !== 'undefined') throw new Error(`the context has ${name}`)
  }
  return vm.runInContext('__bundle', context) as Record<string, unknown>
}
