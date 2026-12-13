import { app } from 'electron'
import path from 'node:path'
import { openSqlite } from './sqlite.js'
import { currentVersion, migrate } from './migrate.js'
import { prepareLibraryDatabase } from './db-location.js'

// Before v2 the database lived in Electron's per-user data folder. It is
// now only read, once, to copy it into a library folder that has none.
export function legacyDatabasePath() {
  return path.join(app.getPath('userData'), 'fic-bible.sqlite')
}

// The app root in dev, app.asar when packaged; Electron's fs reads into asar.
function migrationsDir() {
  return path.join(app.getAppPath(), 'migrations')
}

// The open connection and the library root it belongs to. Choosing
// another library folder switches to that folder's database.
let db = null
let openRoot = null

// Set when the pre-v2 database was copied into the library folder, until
// the author dismisses the notice: { from, to }.
let copyNotice = null

// Opens the library folder's database and brings its schema up to date,
// copying the pre-v2 database in first if the folder has none (spec,
// Database location). If a migration fails, the connection is closed and
// the error propagates, so the app never works against a half-migrated
// schema.
export function openDatabase(root) {
  const libraryRoot = path.normalize(root)
  if (db && openRoot === libraryRoot) return db
  closeDatabase()
  const { file, copiedFrom } = prepareLibraryDatabase(libraryRoot, legacyDatabasePath())
  if (copiedFrom) copyNotice = { from: copiedFrom, to: file }
  const conn = openSqlite(file)
  try {
    migrate(conn, migrationsDir())
  } catch (e) {
    conn.close()
    throw e
  }
  db = conn
  openRoot = libraryRoot
  return db
}

export function databasePath() {
  return db ? db.name : null
}

export function schemaVersion(libraryRoot) {
  return currentVersion(openDatabase(libraryRoot))
}

export function closeDatabase() {
  if (db) {
    db.close()
    db = null
    openRoot = null
  }
}

export function sqliteVersion(libraryRoot) {
  return openDatabase(libraryRoot).prepare('SELECT sqlite_version() AS version').get().version
}

export function databaseCopyNotice() {
  return copyNotice
}

export function dismissCopyNotice() {
  copyNotice = null
}
