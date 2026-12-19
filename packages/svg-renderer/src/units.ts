// Lengths as a person reads them: a number of metres written in one of OFP's
// display units (spec section 3.2's `displayUnits`, a scale bar's `units`).
// Storage is always metres; an inch is exactly 0.0254 m (section 4.1).

/** OFP's display units. */
export type DisplayUnit = 'm' | 'cm' | 'mm' | 'ft' | 'in' | 'ftIn'

export const DISPLAY_UNITS: readonly DisplayUnit[] = Object.freeze(['m', 'cm', 'mm', 'ft', 'in', 'ftIn'])

const INCH = 0.0254
/** Imperial lengths are shown to the nearest 1/16 inch. */
const INCH_PARTS = 16

const isUnit = (v: unknown): v is DisplayUnit => typeof v === 'string' && (DISPLAY_UNITS as readonly string[]).includes(v)

/**
 * The unit a length is shown in: the element's own `units`, else the file's
 * `displayUnits`, else metres. A value that is not one of OFP's units is
 * passed over, as if absent.
 */
export function displayUnit (own: unknown, file: unknown): DisplayUnit {
  return isUnit(own) ? own : isUnit(file) ? file : 'm'
}

/** A non-negative decimal to at most `max` places and at least `min`. */
function decimal (n: number, min: number, max: number): string {
  let s = n.toFixed(max)
  if (max > min) {
    const cut = s.length - (max - min)
    let end = s.length
    while (end > cut && s[end - 1] === '0') end--
    s = s.slice(0, end)
    if (s.endsWith('.')) s = s.slice(0, -1)
  }
  return s
}

/** A whole number of sixteenths of an inch as whole inches and a reduced fraction: "10 1/8", "3/4", "0". */
function inches (parts: number): string {
  const whole = Math.floor(parts / INCH_PARTS)
  let num = parts % INCH_PARTS
  let den = INCH_PARTS
  while (num > 0 && num % 2 === 0) { num /= 2; den /= 2 }
  if (num === 0) return String(whole)
  return whole === 0 ? `${num}/${den}` : `${whole} ${num}/${den}`
}

/**
 * A length in metres written in a display unit: metres to the millimetre
 * with at least two places ("3.00 m", "1.234 m"); centimetres to the
 * millimetre ("12.5 cm"); millimetres whole ("3000 mm"); decimal feet to two
 * places ("9.84 ft"); inches, and feet and inches, to the nearest 1/16 inch
 * ("118 1/8 in", "9′ 10 1/8″"). Lengths are distances, so the sign is
 * dropped; a length that is not finite is written "?".
 */
export function formatLength (metres: number, unit: DisplayUnit): string {
  if (!Number.isFinite(metres)) return '?'
  const m = Math.abs(metres)
  switch (unit) {
    case 'm': return `${decimal(m, 2, 3)} m`
    case 'cm': return `${decimal(m * 100, 0, 1)} cm`
    case 'mm': return `${decimal(m * 1000, 0, 0)} mm`
    case 'ft': return `${decimal(m / (12 * INCH), 2, 2)} ft`
    case 'in': {
      const parts = Math.round(m / INCH * INCH_PARTS)
      return parts === 0 ? '0 in' : `${inches(parts)} in`
    }
    case 'ftIn': {
      const parts = Math.round(m / INCH * INCH_PARTS)
      if (parts === 0) return '0″'
      const perFoot = 12 * INCH_PARTS
      const feet = Math.floor(parts / perFoot)
      const rest = parts % perFoot
      if (feet === 0) return `${inches(rest)}″`
      return `${feet}′ ${inches(rest)}″`
    }
  }
}
