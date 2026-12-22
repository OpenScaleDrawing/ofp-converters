// The pictures of a drawing's images, from a folder laid out as SimpleDraw's "Download all
// my data" lays out its `images`: each picture's file is named by its id in SimpleDraw's
// image store. A drawing's ids are looked up among the names the folder has, and never made
// into a path. A link there is not followed: the folder may come from someone else, and a
// link could reach any picture on the disk, to be packed and sent back.

import fs from 'node:fs'
import path from 'node:path'
import { MAX_PICTURE_BYTES, pictureType, type PictureSource } from '../simpledraw/sections/images.ts'
import { InputRefused } from './inputs.ts'
import { quoted } from './results.ts'

// Names by the id they are for: the name without its ending, in the order of their
// characters.
export function byPictureId (names: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const name of [...names].sort()) {
    const id = name.replace(/\.[^.]*$/, '')
    out.set(id, [...(out.get(id) ?? []), name])
  }
  return out
}

// Of the files for one id, read in turn, the first whose bytes are a picture; else the first
// that could be read, which the export then finds is not one.
export function firstPicture (names: readonly string[], read: (name: string) => Uint8Array | undefined): Uint8Array | undefined {
  let first: Uint8Array | undefined
  for (const name of names) {
    const bytes = read(name)
    if (bytes === undefined) continue
    if (pictureType(bytes) !== undefined) return bytes
    first ??= bytes
  }
  return first
}

// The pictures in a folder. One that is too large, or cannot be read, is left out. Throws
// InputRefused where there is no such folder.
export function folderPictures (folder: string): PictureSource {
  let names: string[]
  try {
    names = fs.readdirSync(folder)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    throw new InputRefused(`the images folder ${quoted(folder)} ${code === 'ENOENT' ? 'does not exist' : code === 'ENOTDIR' ? 'is not a folder' : 'cannot be read'}; nothing was converted`)
  }
  const files = byPictureId(names)
  return id => firstPicture(files.get(id) ?? [], name => {
    const file = path.join(folder, name)
    try {
      const st = fs.lstatSync(file)
      return st.isFile() && st.size <= MAX_PICTURE_BYTES ? fs.readFileSync(file) : undefined
    } catch {
      return undefined
    }
  })
}
