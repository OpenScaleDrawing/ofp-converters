// The only globals the source may use beyond the language itself. Declared as
// interfaces so they merge with the full declarations wherever those are also
// loaded. Anything else (Node modules, process, Buffer, the DOM) is out of
// reach of the source, so it runs unchanged in a browser.

interface Console {
  log (...data: unknown[]): void
  warn (...data: unknown[]): void
  error (...data: unknown[]): void
}
declare var console: Console

interface TextEncoder {
  encode (input?: string): Uint8Array
}
declare var TextEncoder: {
  prototype: TextEncoder
  new (): TextEncoder
}

interface TextDecoder {
  decode (input?: Uint8Array): string
}
declare var TextDecoder: {
  prototype: TextDecoder
  new (label?: string, options?: { fatal?: boolean, ignoreBOM?: boolean }): TextDecoder
}
