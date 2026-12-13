import fs from 'node:fs'
import path from 'node:path'
import { chapterDir } from './paths.js'

// Importing a chapter: one markdown file the author picks (a chapter
// downloaded from Google Docs, say) split into scenes at each line holding
// only ~*~, written as new scene files in an existing, empty chapter. No
// Electron imports, so this is tested with plain `node --test`.
//
// The write boundary (docs/spec.md, File handling): the picked file is
// only read. Each scene file is created new with the 'wx' flag, which
// fails if a file is there, and written once. Nothing is written unless
// the chapter has no scene rows and no .md files in its folder.

const BOM = '﻿'
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

// Google Docs' Markdown download escapes markdown characters, so a break
// typed as ~*~ can arrive as \~\*\~. Backslashes are dropped before
// comparing.
function isBreak(line) {
  return line.replace(/\\/g, '').trim() === '~*~'
}

const isBlank = (line) => line.trim() === ''

// The text of each scene, in order, from a chapter's text. Text before the
// first break is the first scene. Blank lines at either end of a scene are
// dropped; a scene with no text is skipped. Lines keep their own endings
// (CRLF or LF), so each scene is written as it was in the file.
export function splitScenes(text) {
  const lines = text.split(/(?<=\n)/)
  const pieces = [[]]
  for (const line of lines) {
    if (isBreak(line)) pieces.push([])
    else pieces[pieces.length - 1].push(line)
  }
  const scenes = []
  for (const piece of pieces) {
    const first = piece.findIndex((l) => !isBlank(l))
    if (first === -1) continue
    const last = piece.findLastIndex((l) => !isBlank(l))
    scenes.push(piece.slice(first, last + 1).join(''))
  }
  return scenes
}

// The picked file's text, without its byte-order mark, and whether it had
// one. A file that isn't valid UTF-8 is refused: copying it would make
// scene files the editor can't open.
export function readChapterFile(file) {
  let bytes
  try {
    bytes = fs.readFileSync(file)
  } catch (e) {
    throw new Error(`Couldn’t read “${path.basename(file)}”: ${e.code ?? e.message}`)
  }
  let text
  try {
    text = utf8.decode(bytes)
  } catch {
    throw new Error(`“${path.basename(file)}” isn’t UTF-8 text, so nothing was imported.`)
  }
  const bom = text.startsWith(BOM)
  return { text: bom ? text.slice(1) : text, bom }
}

// Scene n of an import: "Scene 3", in 03-scene-3.md.
export function importedScene(n) {
  return { title: `Scene ${n}`, filename: `${String(n).padStart(2, '0')}-scene-${n}.md` }
}

// Splits `file` into scenes in the chapter `chapterId`, which must have no
// scenes. Returns the number of scenes created.
export function importChapter(db, libraryRoot, chapterId, file) {
  if (!Number.isSafeInteger(chapterId) || chapterId < 1) {
    throw new Error(`Chapter id must be a positive integer, got ${JSON.stringify(chapterId)}`)
  }
  const chapter = db
    .prepare(
      `SELECT c.id, c.folder, w.folder AS workFolder
       FROM chapters c JOIN works w ON w.id = c.work_id WHERE c.id = ?`
    )
    .get(chapterId)
  if (!chapter) throw new Error(`Chapter ${chapterId} not found`)

  const rows = db.prepare('SELECT count(*) FROM scenes WHERE chapter_id = ?').pluck().get(chapter.id)
  if (rows > 0) throw new Error('This chapter already has scenes. Import only fills an empty chapter, so nothing was written.')

  const dir = chapterDir(libraryRoot, chapter.workFolder, chapter.folder)
  let entries
  try {
    entries = fs.readdirSync(dir)
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('The chapter’s folder is missing on disk, so nothing was written.')
    throw e
  }
  const md = entries.filter((e) => e.toLowerCase().endsWith('.md'))
  if (md.length > 0) {
    throw new Error(
      `The chapter’s folder already has scene files (“${md[0]}”). Re-import the library to bring them in; nothing was written.`
    )
  }

  const { text, bom } = readChapterFile(file)
  const scenes = splitScenes(text)
  if (scenes.length === 0) throw new Error(`“${path.basename(file)}” has no text, so nothing was imported.`)

  // Rows first, inside a transaction; files last. A file that can't be
  // created throws, and the transaction rolls every row back. Files
  // already written by then stay (the app never deletes prose), and the
  // message names them so a re-import can bring them in.
  const written = []
  db.transaction(() => {
    const insert = db.prepare(
      `INSERT INTO scenes (chapter_id, position, title, filename, pov) VALUES (?, ?, ?, ?, '')`
    )
    scenes.forEach((_, i) => {
      const { title, filename } = importedScene(i + 1)
      insert.run(chapter.id, i + 1, title, filename)
    })
    scenes.forEach((body, i) => {
      const { filename } = importedScene(i + 1)
      try {
        fs.writeFileSync(path.join(dir, filename), (bom ? BOM : '') + body, { encoding: 'utf8', flag: 'wx' })
      } catch (e) {
        const partly = written.length > 0 ? ` ${written.join(', ')} ${written.length === 1 ? 'was' : 'were'} written; re-import the library to bring ${written.length === 1 ? 'it' : 'them'} in.` : ' Nothing was written.'
        throw new Error(`Couldn’t create ${filename}: ${e.code ?? e.message}.${partly}`)
      }
      written.push(filename)
    })
  })()
  return scenes.length
}
