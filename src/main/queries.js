import fs from 'node:fs'
import { countProse, countWords, splitParagraphs } from './prose.js'
import { scenePath } from './paths.js'

// Read-only data access for the v1 screens. No Electron imports, so
// these run in tests and scripts too.
//
// Wordcounts are never in the database (spec: Derived values). A scene's
// count comes from reading its file; chapter and work totals are sums of
// those, done here in JS, not in SQL. A file that can't be read gives
// wordcount: null plus fileError, and totals report how many scenes they
// could not count rather than quietly undercounting.

function readSceneFile(libraryRoot, workFolder, chapterFolder, filename) {
  const file = scenePath(libraryRoot, workFolder, chapterFolder, filename)
  try {
    const { words, paragraphs } = countProse(fs.readFileSync(file, 'utf8'))
    return { path: file, wordcount: words, paragraphs, fileError: null }
  } catch (e) {
    return { path: file, wordcount: null, paragraphs: null, fileError: e.code ?? e.message }
  }
}

// Sum of the expected words that are set, or null if none are: a target
// the author typed, summed at read time like wordcounts, never stored.
function expectedTotal(scenes) {
  const set = scenes.filter((s) => s.expectedWords !== null)
  return set.length === 0 ? null : set.reduce((sum, s) => sum + s.expectedWords, 0)
}

function total(items) {
  let wordcount = 0
  let uncounted = 0
  for (const item of items) {
    if (item.wordcount === null) uncounted++
    else wordcount += item.wordcount
  }
  return { wordcount, uncounted }
}

// Sidebar: works -> chapters -> scenes, with status, each work's
// characters by name, and its note pages in order. Reads no files. Works and chapters with no children
// are included, with empty arrays. Each work, chapter and scene has
// hidden: true or false; the sidebar lists hidden ones in their own groups.
// Each work has its fandom's name, or null. Works come grouped by fandom,
// as on the home page: fandoms in name order, works with none last.
export function navigationTree(db) {
  const rows = db
    .prepare(
      `SELECT w.id AS workId, w.title AS workTitle, w.hidden AS workHidden, f.name AS fandom,
              c.id AS chapterId, c.number, c.title AS chapterTitle, c.status AS chapterStatus, c.hidden AS chapterHidden,
              s.id AS sceneId, s.position, s.title AS sceneTitle, s.status AS sceneStatus, s.hidden AS sceneHidden
       FROM works w
       LEFT JOIN fandoms f ON f.id = w.fandom_id
       LEFT JOIN chapters c ON c.work_id = w.id
       LEFT JOIN scenes s ON s.chapter_id = c.id
       ORDER BY f.name IS NULL, f.name COLLATE NOCASE, w.title COLLATE NOCASE, w.id, c.number, s.position`
    )
    .all()

  const works = []
  const workById = new Map()
  const chapterById = new Map()
  for (const r of rows) {
    let work = workById.get(r.workId)
    if (!work) {
      work = {
        id: r.workId,
        title: r.workTitle,
        hidden: r.workHidden === 1,
        fandom: r.fandom,
        characters: [],
        notePages: [],
        chapters: []
      }
      workById.set(r.workId, work)
      works.push(work)
    }
    if (r.chapterId === null) continue
    let chapter = chapterById.get(r.chapterId)
    if (!chapter) {
      chapter = {
        id: r.chapterId,
        number: r.number,
        title: r.chapterTitle,
        status: r.chapterStatus,
        hidden: r.chapterHidden === 1,
        scenes: []
      }
      chapterById.set(r.chapterId, chapter)
      work.chapters.push(chapter)
    }
    if (r.sceneId === null) continue
    chapter.scenes.push({
      id: r.sceneId,
      position: r.position,
      title: r.sceneTitle,
      status: r.sceneStatus,
      hidden: r.sceneHidden === 1
    })
  }
  const characters = db
    .prepare('SELECT id, work_id AS workId, name FROM characters ORDER BY name COLLATE NOCASE, id')
    .all()
  for (const c of characters) workById.get(c.workId)?.characters.push({ id: c.id, name: c.name })
  const pages = db.prepare('SELECT id, work_id AS workId, name FROM note_pages ORDER BY position').all()
  for (const p of pages) workById.get(p.workId)?.notePages.push({ id: p.id, name: p.name })
  return works
}

// One character's profile: their columns and fields, in order. The notes
// file isn't read here; the notes editor reads it (save.js). Returns null
// for an unknown character.
export function characterProfile(db, characterId) {
  const character = db
    .prepare(
      `SELECT c.id, c.name, c.age, c.birthday, c.filename, w.id AS workId, w.title AS workTitle
       FROM characters c JOIN works w ON w.id = c.work_id WHERE c.id = ?`
    )
    .get(characterId)
  if (!character) return null
  const { workId, workTitle, ...rest } = character
  const fields = db
    .prepare('SELECT id, position, label, value FROM character_fields WHERE character_id = ? ORDER BY position')
    .all(characterId)
  return { ...rest, work: { id: workId, title: workTitle }, fields }
}

// Chapter overview table. Hidden scenes are left out of the table, the
// totals and the edit notes; hiddenScenes says how many there are.
// Returns null for an unknown chapter.
export function chapterOverview(db, libraryRoot, chapterId) {
  const chapter = db
    .prepare(
      `SELECT c.id, c.number, c.title, c.status, c.folder, c.posted_date AS postedDate,
              c.posted_url AS postedUrl, c.notes, w.id AS workId, w.title AS workTitle, w.folder AS workFolder
       FROM chapters c JOIN works w ON w.id = c.work_id
       WHERE c.id = ?`
    )
    .get(chapterId)
  if (!chapter) return null

  // Beat counts are counts of rows, not wordcounts, so SQL does them.
  const rows = db
    .prepare(
      `SELECT s.id, s.position, s.title, s.pov, s.status, s.filename, s.expected_words AS expectedWords,
              count(b.id) AS total,
              count(CASE WHEN b.status = 'planned' THEN 1 END) AS planned,
              count(CASE WHEN b.status = 'in draft' THEN 1 END) AS inDraft,
              count(CASE WHEN b.status = 'cut' THEN 1 END) AS cut
       FROM scenes s LEFT JOIN beats b ON b.scene_id = s.id
       WHERE s.chapter_id = ? AND s.hidden = 0
       GROUP BY s.id
       ORDER BY s.position`
    )
    .all(chapterId)

  const scenes = rows.map(({ total: beatTotal, planned, inDraft, cut, filename, ...scene }) => {
    const file = readSceneFile(libraryRoot, chapter.workFolder, chapter.folder, filename)
    return {
      ...scene,
      wordcount: file.wordcount,
      paragraphs: file.paragraphs,
      fileError: file.fileError,
      beats: { total: beatTotal, planned, inDraft, cut }
    }
  })

  const { workId, workTitle, workFolder, ...rest } = chapter
  return {
    chapter: { ...rest, work: { id: workId, title: workTitle, folder: workFolder } },
    scenes,
    ...total(scenes),
    expectedWords: expectedTotal(scenes),
    hiddenScenes: db.prepare('SELECT count(*) FROM scenes WHERE chapter_id = ? AND hidden = 1').pluck().get(chapterId),
    editNotes: chapterEditNotes(db, chapterId)
  }
}

// Every edit note in a chapter, for its overview: by kind (ignoring case,
// so "Typo" and "typo" fall together, and notes with no kind last), then
// by scene, then by paragraph, then in the order added. Each carries its
// scene's id, position and title. Hidden scenes' notes are left out.
// Reads no files.
export function chapterEditNotes(db, chapterId) {
  return db
    .prepare(
      `SELECT n.id, n.paragraph, n.kind, n.note, n.status,
              s.id AS sceneId, s.position AS scenePosition, s.title AS sceneTitle
       FROM edit_notes n JOIN scenes s ON s.id = n.scene_id
       WHERE s.chapter_id = ? AND s.hidden = 0
       ORDER BY n.kind = '', n.kind COLLATE NOCASE, s.position, n.paragraph, n.id`
    )
    .all(chapterId)
}

// Scene detail: the scene's fields, its file-derived counts, and its beats
// in order. chapterSceneCount lets the screen say "scene 2 of 4". Returns
// null for an unknown scene.
export function sceneDetail(db, libraryRoot, sceneId) {
  const scene = db
    .prepare(
      `SELECT s.id, s.position, s.title, s.pov, s.status, s.filename, s.notes, s.expected_words AS expectedWords,
              (SELECT count(*) FROM scenes sib WHERE sib.chapter_id = s.chapter_id) AS chapterSceneCount,
              c.id AS chapterId, c.number AS chapterNumber, c.title AS chapterTitle, c.folder AS chapterFolder,
              w.id AS workId, w.title AS workTitle, w.folder AS workFolder
       FROM scenes s
       JOIN chapters c ON c.id = s.chapter_id
       JOIN works w ON w.id = c.work_id
       WHERE s.id = ?`
    )
    .get(sceneId)
  if (!scene) return null

  const beats = db
    .prepare(
      `SELECT id, position, kind, content, status, paragraph_ref AS paragraphRef
       FROM beats WHERE scene_id = ? ORDER BY position`
    )
    .all(sceneId)

  const file = readSceneFile(libraryRoot, scene.workFolder, scene.chapterFolder, scene.filename)
  const { chapterId, chapterNumber, chapterTitle, chapterFolder, workId, workTitle, workFolder, ...fields } = scene
  return {
    ...fields,
    chapter: { id: chapterId, number: chapterNumber, title: chapterTitle },
    work: { id: workId, title: workTitle },
    path: file.path,
    wordcount: file.wordcount,
    paragraphs: file.paragraphs,
    fileError: file.fileError,
    beats,
    editNotes: editNotes(db, sceneId)
  }
}

// A scene's edit notes: by paragraph, then in the order they were added.
// Reads no files. An unknown scene just has none.
export function editNotes(db, sceneId) {
  return db
    .prepare('SELECT id, paragraph, kind, note, status FROM edit_notes WHERE scene_id = ? ORDER BY paragraph, id')
    .all(sceneId)
}

// Prose viewer: the scene's file split into paragraphs, in order. The
// split is splitParagraphs, the same function countProse counts with, so
// paragraph N here is what a beat's paragraph_ref N points at. Read-only:
// the file is only ever read. The wordcount is counted from those same
// paragraphs, as countProse does, so it matches the scene detail's.
// previous and next are the scenes either side in the work's reading
// order, crossing chapter ends and skipping hidden scenes and chapters;
// null at the work's first and last scene.
// Returns null for an unknown scene; a file that can't be read gives
// paragraphs: null and wordcount: null plus fileError.
export function sceneProse(db, libraryRoot, sceneId) {
  const scene = db
    .prepare(
      `SELECT s.id, s.title, s.filename,
              c.id AS chapterId, c.number AS chapterNumber, c.title AS chapterTitle, c.folder AS chapterFolder,
              w.id AS workId, w.title AS workTitle, w.folder AS workFolder
       FROM scenes s
       JOIN chapters c ON c.id = s.chapter_id
       JOIN works w ON w.id = c.work_id
       WHERE s.id = ?`
    )
    .get(sceneId)
  if (!scene) return null

  const order = workReadingOrder(db, scene.workId, scene.id)
  const at = order.findIndex((s) => s.id === scene.id)
  return {
    id: scene.id,
    title: scene.title,
    chapter: { id: scene.chapterId, number: scene.chapterNumber, title: scene.chapterTitle },
    work: { id: scene.workId, title: scene.workTitle },
    ...readProse(scenePath(libraryRoot, scene.workFolder, scene.chapterFolder, scene.filename)),
    previous: order[at - 1] ?? null,
    next: order[at + 1] ?? null,
    editNotes: editNotes(db, sceneId)
  }
}

// A scene file's paragraphs and wordcount, for the prose viewers. Only
// ever reads. A file that can't be read gives paragraphs: null and
// wordcount: null plus fileError.
function readProse(file) {
  try {
    const paragraphs = splitParagraphs(fs.readFileSync(file, 'utf8'))
    return { path: file, paragraphs, wordcount: paragraphs.reduce((sum, p) => sum + countWords(p), 0), fileError: null }
  } catch (e) {
    return { path: file, paragraphs: null, wordcount: null, fileError: e.code ?? e.message }
  }
}

// Every shown scene in a work in reading order: by chapter number, then
// by position within the chapter. For flipping from scene to scene across
// chapter ends. The open scene is kept even if it's hidden, so a hidden
// scene opened from its Hidden group still has neighbours.
function workReadingOrder(db, workId, openSceneId) {
  return db
    .prepare(
      `SELECT s.id, s.title, s.position, c.id AS chapterId, c.number AS chapterNumber
       FROM scenes s JOIN chapters c ON c.id = s.chapter_id
       WHERE c.work_id = ? AND ((s.hidden = 0 AND c.hidden = 0) OR s.id = ?)
       ORDER BY c.number, s.position`
    )
    .all(workId, openSceneId)
}

// Whole-chapter prose: every scene's file, in order, each split into
// paragraphs exactly as sceneProse does, so paragraph numbers (which
// restart per scene) match the single-scene viewer. previous and next are
// the work's chapters either side, by number. Hidden scenes are left out,
// so they're left out of export too, and previous and next skip hidden
// chapters. Returns null for an unknown chapter.
export function chapterProse(db, libraryRoot, chapterId) {
  const chapter = db
    .prepare(
      `SELECT c.id, c.number, c.title, c.folder, w.id AS workId, w.title AS workTitle, w.folder AS workFolder
       FROM chapters c JOIN works w ON w.id = c.work_id
       WHERE c.id = ?`
    )
    .get(chapterId)
  if (!chapter) return null

  const scenes = db
    .prepare('SELECT id, position, title, filename FROM scenes WHERE chapter_id = ? AND hidden = 0 ORDER BY position')
    .all(chapterId)
    .map(({ filename, ...scene }) => ({
      ...scene,
      ...readProse(scenePath(libraryRoot, chapter.workFolder, chapter.folder, filename))
    }))

  const chapters = db
    .prepare('SELECT id, number, title FROM chapters WHERE work_id = ? AND (hidden = 0 OR id = ?) ORDER BY number')
    .all(chapter.workId, chapter.id)
  const at = chapters.findIndex((c) => c.id === chapter.id)
  return {
    id: chapter.id,
    number: chapter.number,
    title: chapter.title,
    work: { id: chapter.workId, title: chapter.workTitle },
    scenes,
    ...total(scenes),
    previous: chapters[at - 1] ?? null,
    next: chapters[at + 1] ?? null
  }
}

// Work total: scene counts summed per chapter, chapter totals summed.
// Hidden chapters and hidden scenes don't count.
export function workWordcount(db, libraryRoot, workId) {
  const rows = db
    .prepare(
      `SELECT c.id AS chapterId, c.number, c.folder AS chapterFolder, s.filename, w.folder AS workFolder
       FROM works w
       JOIN chapters c ON c.work_id = w.id AND c.hidden = 0
       LEFT JOIN scenes s ON s.chapter_id = c.id AND s.hidden = 0
       WHERE w.id = ?
       ORDER BY c.number, s.position`
    )
    .all(workId)

  const byChapter = new Map()
  for (const r of rows) {
    if (!byChapter.has(r.chapterId)) byChapter.set(r.chapterId, { id: r.chapterId, number: r.number, scenes: [] })
    if (r.filename !== null) {
      byChapter.get(r.chapterId).scenes.push(readSceneFile(libraryRoot, r.workFolder, r.chapterFolder, r.filename))
    }
  }
  const chapters = [...byChapter.values()].map(({ scenes, ...ch }) => ({ ...ch, ...total(scenes) }))
  return {
    workId,
    wordcount: chapters.reduce((sum, ch) => sum + ch.wordcount, 0),
    uncounted: chapters.reduce((sum, ch) => sum + ch.uncounted, 0),
    chapters
  }
}

// Work overview: the work's own fields, its file-derived total, and every
// chapter with its number, title, status, link, wordcount and expected words
// (the sum of its scenes' that are set, or null). Hidden chapters and
// scenes are left out; hiddenChapters says how many chapters are hidden.
// Returns null for an unknown work.
export function workOverview(db, libraryRoot, workId) {
  const work = db
    .prepare(
      `SELECT w.id, w.title, w.url, w.notes, f.name AS fandom, s.name AS ship
       FROM works w LEFT JOIN fandoms f ON f.id = w.fandom_id LEFT JOIN ships s ON s.id = w.ship_id
       WHERE w.id = ?`
    )
    .get(workId)
  if (!work) return null

  const counts = new Map(workWordcount(db, libraryRoot, workId).chapters.map((ch) => [ch.id, ch]))
  const chapters = db
    .prepare(
      `SELECT c.id, c.number, c.title, c.status, c.posted_url AS postedUrl,
              sum(s.expected_words) AS expectedWords
       FROM chapters c LEFT JOIN scenes s ON s.chapter_id = c.id AND s.hidden = 0
       WHERE c.work_id = ? AND c.hidden = 0
       GROUP BY c.id
       ORDER BY c.number`
    )
    .all(workId)
    .map((ch) => {
      const { wordcount, uncounted } = counts.get(ch.id)
      return { ...ch, wordcount, uncounted }
    })

  const sum = (key) => chapters.reduce((acc, ch) => acc + ch[key], 0)
  return {
    work,
    chapters,
    wordcount: sum('wordcount'),
    uncounted: sum('uncounted'),
    expectedWords: expectedTotal(chapters),
    hiddenChapters: db.prepare('SELECT count(*) FROM chapters WHERE work_id = ? AND hidden = 1').pluck().get(workId)
  }
}

// Home page: every work with its fandom, ship, link and file-derived
// total, plus the total across all of them. Works are grouped by fandom,
// fandoms in name order with works that have none last; within a fandom,
// in the sidebar's order. A work's uncounted scenes are left out of the
// totals and reported, as on its overview. Hidden works are left out
// entirely, from the table and the total; hidden chapters aren't in the
// chapter count.
export function libraryOverview(db, libraryRoot) {
  const works = db
    .prepare(
      `SELECT w.id, w.title, w.url, f.name AS fandom, s.name AS ship, count(c.id) AS chapterCount
       FROM works w
       LEFT JOIN fandoms f ON f.id = w.fandom_id
       LEFT JOIN ships s ON s.id = w.ship_id
       LEFT JOIN chapters c ON c.work_id = w.id AND c.hidden = 0
       WHERE w.hidden = 0
       GROUP BY w.id
       ORDER BY f.name IS NULL, f.name COLLATE NOCASE, w.title COLLATE NOCASE, w.id`
    )
    .all()
    .map((work) => {
      const { wordcount, uncounted } = workWordcount(db, libraryRoot, work.id)
      return { ...work, wordcount, uncounted }
    })
  const sum = (key) => works.reduce((acc, w) => acc + w[key], 0)
  return { works, wordcount: sum('wordcount'), uncounted: sum('uncounted') }
}

// Previously used beat kinds, edit-note kinds, POVs and character field
// labels (from every work), most used first, ties alphabetical.
// Case-sensitive, like the spec's DISTINCT. Blank values (an imported
// scene's POV before it's filled in) aren't suggestions.
export function suggestions(db) {
  const usage = (column, table) =>
    db
      .prepare(
        `SELECT ${column} AS value, count(*) AS count FROM ${table}
         WHERE ${column} <> ''
         GROUP BY ${column} ORDER BY count DESC, ${column}`
      )
      .all()
  // Fandoms and ships hold only names some work uses (edit.js removes the
  // rest), so these are every row, alphabetical.
  const fandoms = db.prepare('SELECT name FROM fandoms ORDER BY name COLLATE NOCASE').pluck().all()
  const ships = db
    .prepare(
      `SELECT s.name, f.name AS fandom FROM ships s JOIN fandoms f ON f.id = s.fandom_id
       ORDER BY s.name COLLATE NOCASE`
    )
    .all()
  return {
    kinds: usage('kind', 'beats'),
    editKinds: usage('kind', 'edit_notes'),
    povs: usage('pov', 'scenes'),
    fieldLabels: usage('label', 'character_fields'),
    fandoms,
    ships
  }
}
