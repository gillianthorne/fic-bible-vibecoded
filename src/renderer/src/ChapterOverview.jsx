import { useState } from 'react'
import { useQuery } from './useQuery.js'
import { QueryError } from './QueryError.jsx'
import ExportButtons from './ExportButtons.jsx'
import ImportChapter from './ImportChapter.jsx'
import { Expected, number, Status, Wordcount } from './labels.jsx'
import {
  CHAPTER_STATUSES,
  EditButton,
  Field,
  FormActions,
  NumberInput,
  SaveError,
  Select,
  toNumber,
  useSave,
  useSuggestions
} from './editing.jsx'
import Notes, { ExternalLink } from './Notes.jsx'
import ChapterEditNotes from './ChapterEditNotes.jsx'

// Every scene in the chapter, so its shape is readable without clicking
// into anything. Wordcounts come from the scene files, read by the main
// process on every load. The header's fields and the chapter's notes can
// be edited, and so can the work's title, as on the work overview.

function WorkTitle({ work, onChanged }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(work.title)
  const { busy, error, save } = useSave()

  if (!editing) {
    return (
      <div className="title-row work-title-row">
        <p className="muted">{work.title}</p>
        <EditButton
          label="Edit work title"
          onClick={() => {
            setTitle(work.title)
            setEditing(true)
          }}
        />
      </div>
    )
  }
  function submit(e) {
    e.preventDefault()
    save(
      () => window.ficBible.updateWork(work.id, { title }),
      () => {
        setEditing(false)
        onChanged()
      }
    )
  }
  return (
    <form className="edit-form chapter-form" onSubmit={submit}>
      <Field label="Work title" wide>
        {(id) => <input id={id} type="text" value={title} required autoFocus onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <p className="muted edit-note">Folder: {work.folder} (the app doesn’t rename folders)</p>
      <SaveError error={error} />
      <FormActions busy={busy} onCancel={() => setEditing(false)} />
    </form>
  )
}

// A posted date and AO3 link are stored as given; leaving them blank
// stores null. The link opens in the default browser.
function ChapterForm({ chapter, onDone, onCancel }) {
  const [num, setNum] = useState(String(chapter.number))
  const [title, setTitle] = useState(chapter.title)
  const [status, setStatus] = useState(chapter.status)
  const [postedDate, setPostedDate] = useState(chapter.postedDate ?? '')
  const [postedUrl, setPostedUrl] = useState(chapter.postedUrl ?? '')
  const { busy, error, save } = useSave()

  function submit(e) {
    e.preventDefault()
    save(
      () =>
        window.ficBible.updateChapter(chapter.id, {
          number: toNumber(num),
          title,
          status,
          postedDate: postedDate === '' ? null : postedDate,
          postedUrl
        }),
      onDone
    )
  }

  return (
    <form className="edit-form chapter-form" onSubmit={submit}>
      <div className="edit-row">
        <Field label="Number">{(id) => <NumberInput id={id} value={num} onChange={setNum} required />}</Field>
        <Field label="Status">{(id) => <Select id={id} value={status} onChange={setStatus} options={CHAPTER_STATUSES} />}</Field>
        <Field label="Posted date">
          {(id) => <input id={id} type="date" value={postedDate} onChange={(e) => setPostedDate(e.target.value)} />}
        </Field>
      </div>
      <Field label="Title" wide>
        {(id) => <input id={id} type="text" value={title} required autoFocus onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <Field label="AO3 link" wide>
        {(id) => <input id={id} type="url" value={postedUrl} onChange={(e) => setPostedUrl(e.target.value)} />}
      </Field>
      <p className="muted edit-note">Folder: {chapter.folder} (the app doesn’t rename folders)</p>
      <SaveError error={error} />
      <FormActions busy={busy} onCancel={onCancel} />
    </form>
  )
}

// actions sit at the right end of the title row (the Export button).
function ChapterHeader({ chapter, onChanged, actions }) {
  const [editing, setEditing] = useState(false)
  return (
    <header>
      <WorkTitle key={chapter.work.id} work={chapter.work} onChanged={onChanged} />
      {editing ? (
        <ChapterForm
          chapter={chapter}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false)
            onChanged()
          }}
        />
      ) : (
        <>
          <div className="title-row">
            <h1>
              Chapter {chapter.number}: {chapter.title}
            </h1>
            <EditButton label="Edit chapter" onClick={() => setEditing(true)} />
            {actions && <div className="title-row-actions">{actions}</div>}
          </div>
          <p>
            <Status value={chapter.status} />
            {chapter.postedDate && <span className="muted"> on {chapter.postedDate}</span>}
          </p>
          {chapter.postedUrl && (
            <p className="posted-url">
              <ExternalLink href={chapter.postedUrl} />
            </p>
          )}
        </>
      )}
    </header>
  )
}

// refreshKey re-reads the chapter without blanking it; onChanged() is
// called after an edit so App can bump it (and refresh the sidebar).
// onOpenScene(sceneId, chapterId, workId) opens a scene's detail; any
// click on its row does it.
// onOpenProse() opens the whole chapter's prose.
export default function ChapterOverview({ chapterId, refreshKey, onChanged, onOpenScene, onOpenProse }) {
  const result = useQuery(() => window.ficBible.chapterOverview(chapterId), chapterId, refreshKey)
  const { editKinds } = useSuggestions(refreshKey)

  if (result.loading) return <p className="muted">Loading…</p>
  if (result.ok === false) return <QueryError what="this chapter" error={result.error} />
  if (result.data === null) return <p className="muted">Chapter not found.</p>

  const { chapter, scenes, wordcount, uncounted, expectedWords, hiddenScenes } = result.data
  return (
    <article className="chapter-overview">
      <ChapterHeader
        key={chapter.id}
        chapter={chapter}
        onChanged={onChanged}
        actions={scenes.length > 0 && <ExportButtons key={`export-${chapter.id}`} chapterId={chapter.id} />}
      />
      {scenes.length > 0 && (
        <button type="button" className="link-button view-prose" onClick={onOpenProse}>
          Read chapter →
        </button>
      )}

      <Notes
        key={`notes-${chapter.id}`}
        notes={chapter.notes}
        what="chapter"
        saveNotes={(notes) => window.ficBible.updateChapter(chapter.id, { notes })}
        onChanged={onChanged}
      />

      {scenes.length === 0 ? (
        <ImportChapter key={`import-${chapter.id}`} chapterId={chapter.id} onImported={onChanged} />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th rowSpan={2} className="num">#</th>
                <th rowSpan={2}>Title</th>
                <th rowSpan={2}>POV</th>
                <th rowSpan={2}>Status</th>
                <th rowSpan={2} className="num">Words</th>
                <th rowSpan={2} className="num">Expected</th>
                <th colSpan={4} className="beats-group">Beats</th>
              </tr>
              <tr>
                <th className="num">Planned</th>
                <th className="num">In draft</th>
                <th className="num">Cut</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {scenes.map((scene) => (
                <tr key={scene.id} onClick={() => onOpenScene(scene.id, chapter.id, chapter.work.id)}>
                  <td className="num">{scene.position}</td>
                  <td>
                    {/* No handler of its own: its click, from the mouse or
                        Enter/Space, reaches the row's. The button is what
                        makes the row reachable by keyboard. */}
                    <button type="button" className="link-button scene-link">
                      {scene.title}
                    </button>
                  </td>
                  <td>{scene.pov}</td>
                  <td>
                    <Status value={scene.status} />
                  </td>
                  <td className="num">
                    <Wordcount scene={scene} />
                  </td>
                  <td className="num">
                    <Expected value={scene.expectedWords} />
                  </td>
                  <td className="num">{scene.beats.planned}</td>
                  <td className="num">{scene.beats.inDraft}</td>
                  <td className="num">{scene.beats.cut}</td>
                  <td className="num">{scene.beats.total}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={4} scope="row">
                  Chapter total
                  {uncounted > 0 && (
                    <span className="file-error">
                      {' '}
                      ({uncounted} {uncounted === 1 ? 'scene' : 'scenes'} not counted)
                    </span>
                  )}
                  {hiddenScenes > 0 && (
                    <span className="muted">
                      {' '}
                      ({hiddenScenes} hidden {hiddenScenes === 1 ? 'scene' : 'scenes'} not counted)
                    </span>
                  )}
                </th>
                <td className="num">{number(wordcount)}</td>
                <td className="num">
                  <Expected value={expectedWords} />
                </td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {scenes.length > 0 && (
        <ChapterEditNotes
          notes={result.data.editNotes}
          scenes={scenes}
          editKinds={editKinds}
          onChanged={onChanged}
          onOpenScene={(sceneId) => onOpenScene(sceneId, chapter.id, chapter.work.id)}
        />
      )}
    </article>
  )
}
