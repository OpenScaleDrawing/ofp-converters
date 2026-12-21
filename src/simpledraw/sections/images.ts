// Images: SimpleDraw image items and OFP's `images`. A SimpleDraw file holds no picture,
// only its id in SimpleDraw's image store. Forward, an image is in the package written
// where its picture was given, and else links to the store; backward, only those two forms
// name a picture SimpleDraw can show. Core holds the rectangle the picture is drawn in; the
// frame and how the picture fits it are the residue's.

import { isJsonObject, type Json, type JsonObject } from '../../util/json.ts'
import { mod360, roundAngle, roundLength } from '../../util/round.ts'
import { LENGTH_EPSILON } from '../constants.ts'
import { attrsOf, hasCoreForm } from './items.ts'
import { angleOf } from './text.ts'

const isPositive = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

export const isImage = (it: JsonObject): boolean => it.itemType === 'image'

// ---- Pictures ------------------------------------------------------------------------

// The most bytes a picture may have, in a package or a drawing's images.
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024
// The most a package's pictures may have together, and how many it may hold, so that what
// the export writes is a package within the limits this converter and the renderer read
// (200 MiB in all, 50 MiB of it for `plan.json`; 1,000 entries).
export const MAX_PACKAGE_PICTURE_BYTES = 150 * 1024 * 1024
export const MAX_PACKAGE_PICTURES = 999
export const MAX_PLAN_BYTES = 50 * 1024 * 1024

// Gives the picture with an id of SimpleDraw's image store, or undefined for one it does
// not have.
export type PictureSource = (imageId: string) => Uint8Array | undefined

// Gives the file a package holds under a name: `unread` for one that is there and could not
// be read (too large, or damaged), undefined for none.
export type AssetSource = (name: string) => Uint8Array | 'unread' | undefined

export interface Picture { name: string, sha256: string, data: Uint8Array }

const startsWith = (bytes: Uint8Array, sig: readonly number[], at = 0): boolean => sig.every((b, i) => bytes[at + i] === b)

// A picture's file ending by its first bytes, whatever it is called; undefined for bytes
// that are no PNG, JPEG or WebP.
export function pictureType (bytes: Uint8Array): 'png' | 'jpg' | 'webp' | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg'
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp'
  return undefined
}

// ---- Ids -------------------------------------------------------------------------------

const STORE = 'https://services.simpledraw.app/images/'
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const STORE_ID = new RegExp(`^${UUID}$`)
const LINKABLE = /^[A-Za-z0-9_-]+$/
const ASSET = new RegExp(`^assets/(${UUID})\\.[A-Za-z0-9]+$`)

// Whether an id has the form SimpleDraw's store gives one, so that it may name a file.
export const isStoreId = (id: string): boolean => STORE_ID.test(id)

// The id of the picture an image shows, or undefined for one that names none SimpleDraw's
// store could hold, which SimpleDraw draws as an empty frame.
export function imageIdOf (it: JsonObject): string | undefined {
  const id = attrsOf(it).imageId
  return typeof id === 'string' && LINKABLE.test(id) ? id : undefined
}

export const isAssetSrc = (src: Json | undefined): boolean => typeof src === 'string' && src.startsWith('assets/')
export const isLinked = (image: JsonObject): boolean => typeof image.src === 'string' && image.src.startsWith(STORE)

// The id an OFP image's `src` gives back; undefined for a picture from anywhere else.
export function imageIdFrom (src: Json | undefined): string | undefined {
  if (typeof src !== 'string') return undefined
  if (src.startsWith(STORE)) return LINKABLE.test(src.slice(STORE.length)) ? src.slice(STORE.length) : undefined
  return ASSET.exec(src)?.[1]
}

// ---- Forward ----------------------------------------------------------------------------

const FITS: ReadonlySet<Json | undefined> = new Set<Json | undefined>([undefined, 'contain', 'stretch', 'scaled', 'cover'])
export const isKnownFit = (fit: Json | undefined): boolean => FITS.has(fit)
export const isCropped = (it: JsonObject): boolean => attrsOf(it).fit === 'cover'
export const isBackground = (it: JsonObject): boolean => attrsOf(it).background === true
export const isFaded = (it: JsonObject): boolean => { const o = attrsOf(it).opacity; return typeof o === 'number' && o < 1 }

// A side as core holds it: the frame's own where it is the frame's to within rounding.
const side = (drawn: number, frame: number): number => (Math.abs(drawn - frame) <= 0.00005 + LENGTH_EPSILON ? frame : roundLength(drawn))

// The width and height SimpleDraw draws an image's picture at in its frame. A ratio or a
// scale that is not a positive number is read as 1, and an unknown fit as `contain`.
export function drawnSize (it: JsonObject): [number, number] {
  const { fit, aspectRatio, scaleFactor } = attrsOf(it)
  const [w, l] = [it.width as number, it.length as number]
  const ratio = isPositive(aspectRatio) ? aspectRatio : 1
  if (fit === 'stretch' || fit === 'cover') return [w, l]
  if (fit === 'scaled') {
    const width = w * (isPositive(scaleFactor) ? scaleFactor : 1)
    return [side(width, w), side(width / ratio, l)]
  }
  return w / ratio <= l ? [w, side(w / ratio, l)] : [side(l * ratio, w), l]
}

// Whether core can hold an image: a picture to name, a place, and a size once rounded.
export const imageHasCoreForm = (it: JsonObject): boolean =>
  imageIdOf(it) !== undefined && hasCoreForm(it) && drawnSize(it).every(v => isPositive(v) && roundLength(v) > 0)

export function forwardImage (it: JsonObject, picture: Picture | undefined): JsonObject {
  const [width, height] = drawnSize(it)
  const rotation = mod360(roundAngle(mod360(typeof it.angle === 'number' && Number.isFinite(it.angle) ? -it.angle * 180 / Math.PI : 0)))
  return {
    id: it.id as string,
    ...(typeof it.name === 'string' ? { name: it.name } : {}),
    src: picture !== undefined ? `assets/${picture.name}` : STORE + imageIdOf(it)!,
    position: [it.x as number, it.y as number],
    width,
    height,
    ...(rotation !== 0 ? { rotation } : {}),
    ...(isBackground(it) ? { stacking: { band: 'back' } } : {})
  }
}

// ---- Backward -----------------------------------------------------------------------------

export function rebuildImage (core: JsonObject, id: string, imageId: string): JsonObject {
  const [x, y] = core.position as [number, number]
  const [width, length] = [core.width as number, core.height as number]
  const background = isJsonObject(core.stacking) && core.stacking.band === 'back'
  return {
    id,
    type: 'item',
    itemType: 'image',
    x,
    y,
    angle: angleOf(core.rotation),
    draft: false,
    width,
    length,
    itemAttributes: { imageId, aspectRatio: width / length, fit: 'contain', ...(background ? { background: true } : {}) },
    ...(typeof core.name === 'string' ? { name: core.name } : {})
  }
}
