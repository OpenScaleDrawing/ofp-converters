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
  // By the id each is for: its name without the ending, in the order of their characters.
  const files = new Map<string, string[]>()
  for (const name of names.sort()) {
    const id = name.replace(/\.[^.]*$/, '')
    files.set(id, [...(files.get(id) ?? []), name])
  }
  // Of the files for one id, the first whose bytes are a picture; else the first that could
  // be read, which the export then finds is not one.
  return id => {
    let first: Uint8Array | undefined
    for (const name of files.get(id) ?? []) {
      const bytes = fileBytes(path.join(folder, name))
      if (bytes === undefined) continue
      if (pictureType(bytes) !== undefined) return bytes
      first ??= bytes
    }
    return first
  }
}

function fileBytes (file: string): Uint8Array | undefined {
  try {
    const st = fs.lstatSync(file)
    return st.isFile() && st.size <= MAX_PICTURE_BYTES ? fs.readFileSync(file) : undefined
  } catch {
    return undefined
  }
}
