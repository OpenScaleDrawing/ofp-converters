// A shrub: its canopy as a scalloped circle inscribed in its rectangle (OFP
// gives a shrub's width and depth as its canopy's).

import type { Primitive } from '../format.ts'
import { OUTLINE_INSIDE, roleFurnitureDefinition } from './role-pieces.ts'
import { scallopedCircle } from './scallop.ts'

const LOBES = 9

export const shrub = roleFurnitureDefinition('shrub', { width: 1, length: 1 }, [], ({ w, l }): Primitive[] =>
  [scallopedCircle({ x: 0, y: 0 }, Math.min(w, l) / 2, LOBES, OUTLINE_INSIDE)])
