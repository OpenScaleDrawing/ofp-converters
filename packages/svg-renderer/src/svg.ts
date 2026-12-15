// The SVG writer. Every string the SVG carries passes through here, so this is
// where characters XML cannot hold are replaced: no file can make the output
// unparseable.

// C0 controls other than tab, newline and carriage return; U+FFFE and U+FFFF;
// and surrogates not in a pair.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu

/** The text with each character XML cannot carry replaced by U+FFFD, and how many were replaced. */
export function cleanXmlText (text: string): { text: string, replaced: number } {
  let replaced = 0
  const out = text.replace(NOT_XML, () => { replaced++; return '�' })
  return { text: out, replaced }
}

/** Text cleaned and escaped for an attribute value or element content. */
export function escapeXml (text: string): string {
  return cleanXmlText(text).text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}
