import fs from 'node:fs'
import path from 'node:path'
import { openSqlite } from './sqlite.js'

// Where the database lives (v2): one file in the library root, so a
// folder-sync tool carries it between laptops with the prose. No Electron
// imports, so it's tested with plain `node --test`; db.js supplies the
// pre-v2 path from Electron's userData folder. See spec, Database location.

export const DB_NAME = 'fic-bible.sqlite'

export function libraryDatabasePath(libraryRoot) {
  return path.join(libraryRoot, DB_NAME)
}

function exists(file) {
  try {
    fs.statSync(file)
    return true
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
}

// Makes sure the library root has a database to open. Returns
// { file, copiedFrom }: copiedFrom is the pre-v2 database's path if it was
// copied in just now, otherwise null.
//
// - The folder has fic-bible.sqlite: nothing to do.
// - It doesn't, and legacyFile exists: copy legacyFile in. The copy is
//   made with VACUUM INTO, which reads through SQLite and so is consistent
//   even if the old file has a journal beside it, into a temporary file
//   that is then renamed into place, so a failed copy never leaves a
//   half-written fic-bible.sqlite for the next open to trust. legacyFile is
//   only read, never changed or deleted.
// - Neither: nothing to do; opening the path creates an empty database.
export function prepareLibraryDatabase(libraryRoot, legacyFile) {
  let stat
  try {
    stat = fs.statSync(libraryRoot)
  } catch {
    throw new Error(`The library folder ${libraryRoot} doesn't exist, so its database can't be opened.`)
  }
  if (!stat.isDirectory()) throw new Error(`The library folder ${libraryRoot} is not a folder.`)

  const file = libraryDatabasePath(libraryRoot)
  if (exists(file) || !legacyFile || !exists(legacyFile)) return { file, copiedFrom: null }

  // Ends .tmp, not .sqlite, so the conflict-copy check never mistakes it
  // for a copy set aside by a sync tool.
  const temp = path.join(libraryRoot, `${DB_NAME}.copy-${process.pid}.tmp`)
  fs.rmSync(temp, { force: true })
  const source = openSqlite(legacyFile)
  try {
    source.prepare('VACUUM INTO ?').run(temp)
  } catch (e) {
    fs.rmSync(temp, { force: true })
    throw e
  } finally {
    source.close()
  }
  // Checked again: renaming would replace a database that arrived (from
  // the sync tool) while the copy was being made.
  if (exists(file)) {
    fs.rmSync(temp, { force: true })
    return { file, copiedFrom: null }
  }
  try {
    fs.renameSync(temp, file)
  } catch (e) {
    fs.rmSync(temp, { force: true })
    throw e
  }
  return { file, copiedFrom: legacyFile }
}

// Files in the library root that a sync tool set aside as conflicting
// copies of the database: any name starting "fic-bible" and ending
// ".sqlite" other than the database itself. Syncthing's are
// fic-bible.sync-conflict-<date>-<time>-<device>.sqlite. Names only,
// sorted. Reads the folder listing and nothing else: a conflict copy is
// never opened.
export function findConflictCopies(libraryRoot) {
  let entries
  try {
    entries = fs.readdirSync(libraryRoot, { withFileTypes: true })
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
  return entries
    .filter((e) => e.isFile() && e.name !== DB_NAME && e.name.startsWith('fic-bible') && e.name.endsWith('.sqlite'))
    .map((e) => e.name)
    .sort()
}
