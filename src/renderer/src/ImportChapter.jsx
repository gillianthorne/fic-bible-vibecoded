import { useState } from 'react'

// Shown on the chapter overview while a chapter has no scenes: an Import
// chapter button that asks for a markdown file (a chapter downloaded from
// Google Docs, say) and splits it into scenes at each line holding only
// ~*~. The picked file is only read. On success onImported() refreshes
// the chapter and the sidebar; on failure the reason shows below.
export default function ImportChapter({ chapterId, onImported }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function run() {
    setBusy(true)
    setError(null)
    const result = await window.ficBible.importChapter(chapterId)
    setBusy(false)
    if (result.ok === false) setError(result.error)
    else if (result.data) onImported()
  }

  return (
    <div className="chapter-import">
      <p className="muted">
        No scenes in this chapter. Import a markdown file to split it into scenes at each <code>~*~</code> line.
      </p>
      <button type="button" className="export-toggle" disabled={busy} onClick={run}>
        {busy ? 'Importing…' : 'Import chapter…'}
      </button>
      {error && (
        <p className="file-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
