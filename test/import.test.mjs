// Importing a library folder. Needs the Electron-built SQLite module:
// run through `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openSqlite } from '../src/main/sqlite.js'
import { migrate } from '../src/main/migrate.js'
import { deleteWorks, importLibrary, scanLibrary, worksMissingFrom } from '../src/main/import.js'

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url))

function freshDb() {
  const db = openSqlite(':memory:')
  migrate(db, MIGRATIONS)
  return db
}

// Builds a library from { 'work/chapters/01-ch/01-scene.md': 'text', 'work/chapters/01-ch/': null }.
// A key ending in a separator is an empty folder.
function makeLibrary(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fic-bible-import-')))
  for (const [rel, text] of Object.entries(files)) {
    const parts = rel.split('/').filter(Boolean)
    const full = path.join(root, ...parts)
    if (rel.endsWith('/')) fs.mkdirSync(full, { recursive: true })
    else {
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, text)
    }
  }
  return root
}

// Every file under root with its contents, to prove the import wrote nothing.
function snapshot(root) {
  const out = {}
  for (const name of fs.readdirSync(root, { recursive: true })) {
    const full = path.join(root, name)
    out[name] = fs.statSync(full).isDirectory() ? '<dir>' : fs.readFileSync(full, 'utf8')
  }
  return out
}

const reasonFor = (skipped, ...segments) => skipped.find((s) => s.path === path.join(...segments))?.reason

test('maps folders and ##-title names to works, chapters and scenes', () => {
  const root = makeLibrary({
    'Ash and Iron/chapters/01-The Gate/01-arrival.md': 'One two three.',
    'Ash and Iron/chapters/01-The Gate/02-the argument.md': '',
    'Ash and Iron/chapters/02-Smoke/': null,
    'Second Work/chapters/': null
  })
  const db = freshDb()
  const result = importLibrary(db, root)

  assert.deepEqual(result.added, { works: 2, chapters: 2, scenes: 2, characters: 0, notePages: 0 })
  assert.deepEqual(result.skipped, [])

  const rows = db
    .prepare(
      `SELECT w.title AS work, w.folder AS workFolder, c.number, c.title AS chapter, c.folder, c.status AS chapterStatus,
              s.position, s.title AS scene, s.filename, s.pov, s.status
       FROM works w LEFT JOIN chapters c ON c.work_id = w.id LEFT JOIN scenes s ON s.chapter_id = c.id
       ORDER BY w.title, c.number, s.position`
    )
    .all()
  assert.deepEqual(rows, [
    { work: 'Ash and Iron', workFolder: 'Ash and Iron', number: 1, chapter: 'The Gate', folder: '01-The Gate',
      chapterStatus: 'drafting', position: 1, scene: 'arrival', filename: '01-arrival.md', pov: '', status: 'outlined' },
    { work: 'Ash and Iron', workFolder: 'Ash and Iron', number: 1, chapter: 'The Gate', folder: '01-The Gate',
      chapterStatus: 'drafting', position: 2, scene: 'the argument', filename: '02-the argument.md', pov: '', status: 'outlined' },
    { work: 'Ash and Iron', workFolder: 'Ash and Iron', number: 2, chapter: 'Smoke', folder: '02-Smoke',
      chapterStatus: 'drafting', position: null, scene: null, filename: null, pov: null, status: null },
    { work: 'Second Work', workFolder: 'Second Work', number: null, chapter: null, folder: null,
      chapterStatus: null, position: null, scene: null, filename: null, pov: null, status: null }
  ])
})

test('the title is everything after ##-, kept as written', () => {
  const root = makeLibrary({ 'W/chapters/007-Part-two, the  return/12-a-b-c.md': '' })
  const { works } = scanLibrary(root)
  assert.equal(works[0].chapters[0].number, 7)
  assert.equal(works[0].chapters[0].title, 'Part-two, the  return')
  assert.equal(works[0].chapters[0].scenes[0].position, 12)
  assert.equal(works[0].chapters[0].scenes[0].title, 'a-b-c')
})

test('skips what does not fit the layout, with a reason, and ignores hidden entries', () => {
  const root = makeLibrary({
    'loose.md': '',
    '.ficbible-test-library': '',
    'W/chapters/notes.txt': '',
    'W/chapters/chapter one/': null,
    'Old Layout/01-Chapter/01-a.md': '',
    'W/characters/': null,
    'W/notes/': null,
    'W/chapters/00-Prologue/': null,
    'W/chapters/01-/': null,
    'W/chapters/01-Real/01-ok.md': '',
    'W/chapters/01-Real/02-notes.txt': '',
    'W/chapters/01-Real/draft.md': '',
    'W/chapters/01-Real/03-SHOUT.MD': '',
    'W/chapters/01-Real/04-.md': '',
    'W/chapters/01-Real/old/': null,
    'W/chapters/01-Real/.swp': ''
  })
  const { works, skipped } = scanLibrary(root)

  assert.match(reasonFor(skipped, 'loose.md'), /top of the library/)
  assert.match(reasonFor(skipped, 'W', 'chapters', 'notes.txt'), /not in a chapter folder/)
  assert.match(reasonFor(skipped, 'W', 'chapters', 'chapter one'), /##-title/)
  assert.match(reasonFor(skipped, 'Old Layout'), /no “chapters” folder/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '00-Prologue'), /1 or more/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-'), /##-title/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Real', '02-notes.txt'), /not a \.md file/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Real', 'draft.md'), /##-title/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Real', '03-SHOUT.MD'), /not a \.md file/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Real', '04-.md'), /##-title/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Real', 'old'), /folder inside a chapter/)
  assert.equal(skipped.length, 11, JSON.stringify(skipped))

  const w = works.find((work) => work.folder === 'W')
  assert.deepEqual(
    w.chapters.map((c) => c.folder),
    ['01-Real']
  )
  assert.deepEqual(
    w.chapters[0].scenes.map((s) => s.filename),
    ['01-ok.md']
  )
})

test('two new items with the same number are both skipped', () => {
  const root = makeLibrary({
    'W/chapters/01-A/01-x.md': '',
    'W/chapters/01-A/01-y.md': '',
    'W/chapters/01-B/': null
  })
  const db = freshDb()
  const { added, skipped } = importLibrary(db, root)
  assert.deepEqual(added, { works: 1, chapters: 0, scenes: 0, characters: 0, notePages: 0 })
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-A'), /also uses number 1/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-B'), /also uses number 1/)
})

test('re-import adds only what is new and leaves existing rows alone', () => {
  const root = makeLibrary({ 'W/chapters/01-One/01-first.md': '' })
  const db = freshDb()
  importLibrary(db, root)

  // Edits made in the app, which a re-import must not undo.
  db.prepare(`UPDATE scenes SET title = 'Renamed', pov = 'Mara', status = 'drafted'`).run()
  db.prepare(`UPDATE chapters SET title = 'Edited chapter'`).run()

  fs.writeFileSync(path.join(root, 'W', 'chapters', '01-One', '02-second.md'), '')
  fs.mkdirSync(path.join(root, 'W', 'chapters', '02-Two'))

  const again = importLibrary(db, root)
  assert.deepEqual(again.added, { works: 0, chapters: 1, scenes: 1, characters: 0, notePages: 0 })
  assert.deepEqual(again.skipped, [])
  assert.deepEqual(db.prepare('SELECT title, pov, status FROM scenes ORDER BY position').all(), [
    { title: 'Renamed', pov: 'Mara', status: 'drafted' },
    { title: 'second', pov: '', status: 'outlined' }
  ])
  assert.equal(db.prepare('SELECT title FROM chapters WHERE number = 1').pluck().get(), 'Edited chapter')

  const third = importLibrary(db, root)
  assert.deepEqual(third.added, { works: 0, chapters: 0, scenes: 0, characters: 0, notePages: 0 })
})

test('a new file whose number is taken by an existing row is skipped', () => {
  const root = makeLibrary({ 'W/chapters/01-One/01-first.md': '', 'W/chapters/01-One/': null })
  const db = freshDb()
  importLibrary(db, root)

  fs.writeFileSync(path.join(root, 'W', 'chapters', '01-One', '01-rival.md'), '')
  fs.mkdirSync(path.join(root, 'W', 'chapters', '01-Other'))
  const { added, skipped } = importLibrary(db, root)
  assert.deepEqual(added, { works: 0, chapters: 0, scenes: 0, characters: 0, notePages: 0 })
  // The existing file is also on disk, so the scan sees two scenes numbered
  // 1; the new one is the one reported.
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-One', '01-rival.md'), /number 1/)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Other'), /number 1/)
  assert.equal(skipped.length, 2)
})

test('a scene file differing only in case from an existing one is skipped', () => {
  const db = freshDb()
  const root = makeLibrary({ 'W/chapters/01-One/': null })
  importLibrary(db, root)
  const chapterId = db.prepare('SELECT id FROM chapters').pluck().get()
  // Stand-in for a file that existed under the other case (only possible
  // on a case-sensitive filesystem).
  db.prepare(`INSERT INTO scenes (chapter_id, position, title, filename, pov) VALUES (?, 5, 'x', '02-Scene.md', '')`).run(
    chapterId
  )
  fs.writeFileSync(path.join(root, 'W', 'chapters', '01-One', '02-scene.md'), '')
  const { added, skipped } = importLibrary(db, root)
  assert.equal(added.scenes, 0)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-One', '02-scene.md'), /differs only in case/)
})

test('symbolic links are skipped, not followed', (t) => {
  const target = makeLibrary({ '01-x.md': '' })
  const root = makeLibrary({ 'W/chapters/': null })
  try {
    fs.symlinkSync(target, path.join(root, 'W', 'chapters', '01-Linked'), 'dir')
  } catch (e) {
    t.skip(`can't create a symlink here (${e.code})`)
    return
  }
  const { works, skipped } = scanLibrary(root)
  assert.equal(works[0].chapters.length, 0)
  assert.match(reasonFor(skipped, 'W', 'chapters', '01-Linked'), /symbolic link/)
})

test('a work laid out the pre-v2 way is imported with no chapters, and reported', () => {
  const root = makeLibrary({ 'Old/01-One/01-a.md': 'words' })
  const db = freshDb()
  const { added, skipped } = importLibrary(db, root)
  assert.deepEqual(added, { works: 1, chapters: 0, scenes: 0, characters: 0, notePages: 0 })
  assert.match(reasonFor(skipped, 'Old'), /move this work’s chapter folders into one/)
  assert.equal(skipped.length, 1)
})

test('importing writes nothing to disk', () => {
  const root = makeLibrary({
    'W/chapters/01-One/01-a.md': 'Some prose.\r\n\r\nMore.',
    'W/chapters/01-One/bad name.md': 'keep me',
    'W/chapters/02-Two/': null
  })
  const before = snapshot(root)
  importLibrary(freshDb(), root)
  assert.deepEqual(snapshot(root), before)
})

test('a failure part-way adds nothing', () => {
  const root = makeLibrary({ 'A/chapters/01-One/01-a.md': '', 'B/chapters/01-One/01-b.md': '' })
  const db = freshDb()
  // Make the second work's insert fail.
  db.exec(`CREATE TRIGGER no_b BEFORE INSERT ON works WHEN NEW.folder = 'B' BEGIN SELECT RAISE(ABORT, 'boom'); END`)
  assert.throws(() => importLibrary(db, root), /boom/)
  assert.equal(db.prepare('SELECT count(*) FROM works').pluck().get(), 0)
  assert.equal(db.prepare('SELECT count(*) FROM scenes').pluck().get(), 0)
})

test('worksMissingFrom lists works with no folder in the new library; deleteWorks cascades', () => {
  const oldRoot = makeLibrary({ 'Kept/chapters/01-One/01-a.md': '', 'Gone/chapters/01-One/01-b.md': '' })
  const newRoot = makeLibrary({ 'Kept/': null, 'Gone.md': '' })
  const db = freshDb()
  importLibrary(db, oldRoot)
  const sceneId = db.prepare(`SELECT id FROM scenes WHERE filename = '01-b.md'`).pluck().get()
  db.prepare(`INSERT INTO beats (scene_id, position, kind, content) VALUES (?, 1, 'plot', 'x')`).run(sceneId)

  const missing = worksMissingFrom(db, newRoot)
  assert.deepEqual(
    missing.map((w) => w.folder),
    ['Gone']
  )

  const before = snapshot(oldRoot)
  assert.equal(deleteWorks(db, missing.map((w) => w.id)), 1)
  assert.deepEqual(db.prepare('SELECT folder FROM works').pluck().all(), ['Kept'])
  assert.equal(db.prepare('SELECT count(*) FROM beats').pluck().get(), 0)
  assert.equal(db.prepare('SELECT count(*) FROM scenes').pluck().get(), 1)
  assert.deepEqual(snapshot(oldRoot), before)
})

test('.md files in a work’s characters folder are imported as characters, once', () => {
  const root = makeLibrary({
    'W/chapters/': null,
    'W/characters/Marie-Philip.md': 'Tims order: medium double-double',
    'W/characters/Laura Stacey.md': '',
    'W/characters/photo.png': '',
    'W/characters/old/': null,
    'W/characters/.hidden.md': ''
  })
  const db = freshDb()
  const before = snapshot(root)
  const { added, skipped } = importLibrary(db, root)
  assert.deepEqual(added, { works: 1, chapters: 0, scenes: 0, characters: 2, notePages: 0 })
  assert.deepEqual(db.prepare('SELECT name, filename, age FROM characters ORDER BY name').all(), [
    { name: 'Laura Stacey', filename: 'Laura Stacey.md', age: '' },
    { name: 'Marie-Philip', filename: 'Marie-Philip.md', age: '' }
  ])
  assert.match(reasonFor(skipped, 'W', 'characters', 'photo.png'), /not a \.md file/)
  assert.match(reasonFor(skipped, 'W', 'characters', 'old'), /folder inside the characters folder/)
  assert.equal(skipped.length, 2)
  assert.deepEqual(snapshot(root), before)

  db.prepare("UPDATE characters SET name = 'Poulin' WHERE filename = 'Marie-Philip.md'").run()
  assert.deepEqual(importLibrary(db, root).added, { works: 0, chapters: 0, scenes: 0, characters: 0, notePages: 0 })
  assert.equal(db.prepare("SELECT name FROM characters WHERE filename = 'Marie-Philip.md'").pluck().get(), 'Poulin')
})

test('the database and its journal at the top of the library are not reported', () => {
  const root = makeLibrary({
    'fic-bible.sqlite': '',
    'fic-bible.sqlite-journal': '',
    'fic-bible.sync-conflict-20261213-101500-ABCDEFG.sqlite': '',
    'W/chapters/01-One/01-a.md': ''
  })
  const { skipped } = scanLibrary(root)
  assert.deepEqual(
    skipped.map((s) => s.path),
    ['fic-bible.sync-conflict-20261213-101500-ABCDEFG.sqlite']
  )
})
