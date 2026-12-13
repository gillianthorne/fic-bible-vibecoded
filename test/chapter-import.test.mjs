// Importing a chapter: one markdown file split at ~*~ lines into new
// scene files in an empty chapter. Needs the Electron-built SQLite module:
// run through `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openSqlite } from '../src/main/sqlite.js'
import { migrate } from '../src/main/migrate.js'
import { importLibrary } from '../src/main/import.js'
import { createChapter, createScene, createWork } from '../src/main/create.js'
import { importChapter, splitScenes } from '../src/main/chapter-import.js'
import { createHandlers } from '../src/main/handlers.js'

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url))

function setup() {
  const db = openSqlite(':memory:')
  migrate(db, MIGRATIONS)
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fic-bible-chimport-')))
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fic-bible-download-')))
  const workId = createWork(db, root, 'W')
  const chapterId = createChapter(db, root, workId, 'One')
  const dir = path.join(root, 'W', 'chapters', '01-One')
  const pick = (name, content) => {
    const file = path.join(outside, name)
    fs.writeFileSync(file, content)
    return file
  }
  return { db, root, chapterId, dir, pick }
}

test('splits at ~*~ lines, escaped or not, dropping blank edges and empty scenes', () => {
  assert.deepEqual(splitScenes('First.\n\n~*~\n\nSecond,\nline two.\n\n\\~\\*\\~\n  ~*~  \n\nThird.\n'), [
    'First.\n',
    'Second,\nline two.\n',
    'Third.\n'
  ])
  assert.deepEqual(splitScenes('A\r\n\r\n~\\*~\r\nB'), ['A\r\n', 'B'])
  assert.deepEqual(splitScenes('no breaks at all'), ['no breaks at all'])
  // ~*~ inside a line isn't a break.
  assert.deepEqual(splitScenes('she wrote ~*~ on the wall'), ['she wrote ~*~ on the wall'])
  assert.deepEqual(splitScenes('\n~*~\n\n'), [])
})

test('writes ##-scene-#.md files and rows, which a re-import recognises', () => {
  const { db, root, chapterId, dir, pick } = setup()
  const file = pick('Chapter 1.md', '# Chapter One\n\nIt rained.\n\n~*~\n\nIt stopped.\n')
  assert.equal(importChapter(db, root, chapterId, file), 2)
  assert.deepEqual(
    db.prepare('SELECT position, title, filename, status FROM scenes WHERE chapter_id = ? ORDER BY position').all(chapterId),
    [
      { position: 1, title: 'Scene 1', filename: '01-scene-1.md', status: 'outlined' },
      { position: 2, title: 'Scene 2', filename: '02-scene-2.md', status: 'outlined' }
    ]
  )
  assert.equal(fs.readFileSync(path.join(dir, '01-scene-1.md'), 'utf8'), '# Chapter One\n\nIt rained.\n')
  assert.equal(fs.readFileSync(path.join(dir, '02-scene-2.md'), 'utf8'), 'It stopped.\n')
  // The picked file is untouched.
  assert.equal(fs.readFileSync(file, 'utf8'), '# Chapter One\n\nIt rained.\n\n~*~\n\nIt stopped.\n')
  assert.deepEqual(importLibrary(db, root).added, { works: 0, chapters: 0, scenes: 0, characters: 0, notePages: 0 })
})

test('keeps CRLF line endings and a byte-order mark', () => {
  const { db, root, chapterId, dir, pick } = setup()
  importChapter(db, root, chapterId, pick('c.md', '﻿One\r\n~*~\r\nTwo\r\n'))
  assert.deepEqual(fs.readFileSync(path.join(dir, '01-scene-1.md')), Buffer.from('﻿One\r\n', 'utf8'))
  assert.deepEqual(fs.readFileSync(path.join(dir, '02-scene-2.md')), Buffer.from('﻿Two\r\n', 'utf8'))
})

test('refuses a chapter with scenes, scene files on disk, or a file with no text, writing nothing', () => {
  const { db, root, chapterId, dir, pick } = setup()
  const file = pick('c.md', 'Text')

  assert.throws(() => importChapter(db, root, chapterId, pick('empty.md', '\n~*~\n')), /has no text/)
  assert.throws(() => importChapter(db, root, chapterId, pick('bad.md', Buffer.from([0xff, 0xfe, 0x41]))), /isn’t UTF-8/)
  assert.deepEqual(fs.readdirSync(dir), [])

  fs.writeFileSync(path.join(dir, 'stray.MD'), 'already here')
  assert.throws(() => importChapter(db, root, chapterId, file), /already has scene files \(“stray\.MD”\)/)
  assert.equal(fs.readFileSync(path.join(dir, 'stray.MD'), 'utf8'), 'already here')
  fs.rmSync(path.join(dir, 'stray.MD'))

  createScene(db, root, chapterId, 'Existing')
  assert.throws(() => importChapter(db, root, chapterId, file), /already has scenes/)
  assert.deepEqual(fs.readdirSync(dir), ['01-Existing.md'])
  assert.equal(db.prepare('SELECT count(*) FROM scenes').pluck().get(), 1)
})

test('refuses a missing chapter folder and an unknown chapter', () => {
  const { db, root, chapterId, dir, pick } = setup()
  const file = pick('c.md', 'Text')
  assert.throws(() => importChapter(db, root, 99, file), /Chapter 99 not found/)
  fs.rmdirSync(dir)
  assert.throws(() => importChapter(db, root, chapterId, file), /folder is missing/)
  assert.equal(db.prepare('SELECT count(*) FROM scenes').pluck().get(), 0)
})

test('handler asks for a file, returns the scene count, or null if cancelled', async () => {
  const { db, root, chapterId, pick } = setup()
  const file = pick('c.md', 'A\n~*~\nB\n~*~\nC\n')
  const open = () => ({ db, libraryRoot: root })
  const cancelled = createHandlers(open, null, null, null, { chooseFile: async () => null })
  assert.deepEqual(await cancelled['chapter:import'](chapterId), { ok: true, data: null })
  assert.equal((await createHandlers(open)['chapter:import'](chapterId)).ok, false)
  const handlers = createHandlers(open, null, null, null, { chooseFile: async () => file })
  assert.deepEqual(await handlers['chapter:import'](chapterId), { ok: true, data: 3 })
  const again = await handlers['chapter:import'](chapterId)
  assert.equal(again.ok, false)
  assert.match(again.error, /already has scenes/)
})
