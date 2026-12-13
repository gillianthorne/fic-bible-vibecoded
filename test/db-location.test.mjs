// Where the database lives (spec, Database location). Needs the
// Electron-built SQLite module: run through `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openSqlite } from '../src/main/sqlite.js'
import { currentVersion, migrate } from '../src/main/migrate.js'
import { DB_NAME, findConflictCopies, libraryDatabasePath, prepareLibraryDatabase } from '../src/main/db-location.js'

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url))

const tempDir = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))

// A pre-v2 database in a stand-in for the userData folder, with one work.
function legacyDatabase(title = 'Old work') {
  const file = path.join(tempDir('fic-bible-userdata-'), 'fic-bible.sqlite')
  const db = openSqlite(file)
  migrate(db, MIGRATIONS)
  db.prepare('INSERT INTO works (title, folder) VALUES (?, ?)').run(title, title)
  db.close()
  return file
}

const workTitles = (file) => {
  const db = openSqlite(file, { readonly: true })
  try {
    return db.prepare('SELECT title FROM works ORDER BY title').pluck().all()
  } finally {
    db.close()
  }
}

test('the database is fic-bible.sqlite in the library root', () => {
  const root = tempDir('fic-bible-lib-')
  assert.equal(libraryDatabasePath(root), path.join(root, 'fic-bible.sqlite'))
  assert.equal(DB_NAME, 'fic-bible.sqlite')
})

test('a library folder with a database keeps it, and the old one is not copied', () => {
  const root = tempDir('fic-bible-lib-')
  const existing = openSqlite(libraryDatabasePath(root))
  migrate(existing, MIGRATIONS)
  existing.prepare('INSERT INTO works (title, folder) VALUES (?, ?)').run('Synced work', 'Synced work')
  existing.close()
  const legacy = legacyDatabase()

  const result = prepareLibraryDatabase(root, legacy)
  assert.deepEqual(result, { file: libraryDatabasePath(root), copiedFrom: null })
  assert.deepEqual(workTitles(result.file), ['Synced work'])
  assert.deepEqual(workTitles(legacy), ['Old work'])
})

test('a library folder with no database gets a copy of the old one, which is left in place', () => {
  const root = tempDir('fic-bible-lib-')
  const legacy = legacyDatabase()
  const before = fs.readFileSync(legacy)

  const result = prepareLibraryDatabase(root, legacy)
  assert.deepEqual(result, { file: libraryDatabasePath(root), copiedFrom: legacy })
  assert.deepEqual(workTitles(result.file), ['Old work'])
  assert.deepEqual(fs.readFileSync(legacy), before)

  // The schema version comes across, so the copy isn't migrated again.
  const copy = openSqlite(result.file)
  const old = openSqlite(legacy, { readonly: true })
  assert.equal(currentVersion(copy), currentVersion(old))
  copy.close()
  old.close()

  // No temporary file is left behind.
  assert.deepEqual(fs.readdirSync(root), [DB_NAME])
})

test('the copy happens once: the next open uses the library copy', () => {
  const root = tempDir('fic-bible-lib-')
  const legacy = legacyDatabase()
  prepareLibraryDatabase(root, legacy)
  assert.equal(prepareLibraryDatabase(root, legacy).copiedFrom, null)
})

test('with no database anywhere nothing is written, and opening creates an empty one', () => {
  const root = tempDir('fic-bible-lib-')
  const missing = path.join(tempDir('fic-bible-userdata-'), 'fic-bible.sqlite')
  const result = prepareLibraryDatabase(root, missing)
  assert.deepEqual(result, { file: libraryDatabasePath(root), copiedFrom: null })
  assert.deepEqual(fs.readdirSync(root), [])
  assert.equal(fs.existsSync(missing), false)
})

test('a library folder that does not exist is an error, and nothing is created', () => {
  const root = path.join(tempDir('fic-bible-lib-'), 'gone')
  assert.throws(() => prepareLibraryDatabase(root, legacyDatabase()), /doesn't exist/)
  assert.equal(fs.existsSync(root), false)
})

test('conflict copies are files beside the database named fic-bible…sqlite', () => {
  const root = tempDir('fic-bible-lib-')
  const files = [
    DB_NAME,
    `${DB_NAME}-journal`,
    'fic-bible.sync-conflict-20261213-101500-ABCDEFG.sqlite',
    'fic-bible (conflicted copy 2026-12-13).sqlite',
    'fic-bible-LAPTOP.sqlite',
    `${DB_NAME}.copy-123.tmp`,
    'notes.sqlite',
    'fic-bible.md'
  ]
  for (const name of files) fs.writeFileSync(path.join(root, name), '')
  fs.mkdirSync(path.join(root, 'fic-bible-folder.sqlite'))
  assert.deepEqual(findConflictCopies(root), [
    'fic-bible (conflicted copy 2026-12-13).sqlite',
    'fic-bible-LAPTOP.sqlite',
    'fic-bible.sync-conflict-20261213-101500-ABCDEFG.sqlite'
  ])
})

test('no conflict copies in a folder that does not exist', () => {
  assert.deepEqual(findConflictCopies(path.join(tempDir('fic-bible-lib-'), 'gone')), [])
})
