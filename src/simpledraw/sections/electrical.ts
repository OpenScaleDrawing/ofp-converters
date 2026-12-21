// Electrical and lighting symbols. OFP has no types for them, so each is an item of type
// `other`, named as SimpleDraw's palette names it and with SimpleDraw's own type as its
// catalogue id, by which it comes back. The identifier drawn beside a symbol is part of the
// symbol, and in the residue only.

interface Symbol { name: string, text?: string }

const SYMBOLS: Readonly<Record<string, Symbol>> = {
  electricalOutletDuplex: { name: 'Duplex Outlet' },
  electricalOutletFloor: { name: 'Floor Outlet' },
  electricalOutletCeiling: { name: 'Ceiling Outlet' },
  electricalOutletEv: { name: 'EV Charger Outlet' },
  electricalOutletJunction: { name: 'Junction Box' },
  electricalSwitch: { name: 'Switch' },
  electricalAlarmSmoke: { name: 'Smoke Detector', text: '*SD' },
  electricalAlarmCo: { name: 'Carbon Monoxide Alarm', text: '*CM' },
  electricalFanExhaust: { name: 'Exhaust Fan' },
  electricalFanCombo: { name: 'Fan + Light Combo' },
  electricalFanCeiling: { name: 'Ceiling Fan' },
  electricalLightCeiling: { name: 'Ceiling Mounted Light' },
  electricalLightPendant: { name: 'Pendant Ceiling Light' },
  electricalLightRecessed: { name: 'Recessed Ceiling Light' },
  electricalLightDirectional: { name: 'Recessed Directional Light' },
  electricalLightVapor: { name: 'Vapor Proof Light', text: '*VP' },
  electricalLightWall: { name: 'Wall Mounted Light' },
  electricalLightUnderCabinet: { name: 'Under-cabinet Light', text: '*UC' },
  electricalLightFlatPanel: { name: 'Surface Mounted Flat Panel' }
}

// The palette's name for a type, and the identifier its tool writes; undefined for a type
// that is not one of these symbols.
export const electricalSymbol = (itemType: string): Symbol | undefined => (Object.hasOwn(SYMBOLS, itemType) ? SYMBOLS[itemType] : undefined)
