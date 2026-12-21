import { useEffect, useState } from 'react'

// Shown above every screen (spec, Database location): conflict copies a
// sync tool has set aside beside the database, and, once, that the pre-v2
// database was copied into the library folder. Read again on each change to
// the library and each time the window comes back into focus, so a
// conflict copy that arrives or is dealt with while the app is open shows
// or goes.
export default function DatabaseNotices({ refreshKey }) {
  const [notices, setNotices] = useState({ copied: null, conflicts: [] })
  const [focusCount, setFocusCount] = useState(0)

  useEffect(() => {
    const onFocus = () => setFocusCount((n) => n + 1)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  useEffect(() => {
    let current = true
    window.ficBible.databaseNotices().then((result) => {
      if (current && result.ok) setNotices(result.data)
    })
    return () => {
      current = false
    }
  }, [refreshKey, focusCount])

  const dismissCopy = async () => {
    await window.ficBible.dismissCopyNotice()
    setNotices((prev) => ({ ...prev, copied: null }))
  }

  const { copied, conflicts } = notices
  if (!copied && conflicts.length === 0) return null

  return (
    <div className="database-notices">
      {conflicts.length > 0 && (
        <div className="database-conflicts" role="alert">
          <strong>
            {conflicts.length === 1
              ? 'Your sync tool set aside a conflicting copy of the database.'
              : `Your sync tool set aside ${conflicts.length} conflicting copies of the database.`}
          </strong>
          <ul>
            {conflicts.map((name) => (
              <li key={name}>
                <code>{name}</code>
              </li>
            ))}
          </ul>
          <p>
            Changes made in {conflicts.length === 1 ? 'that copy are' : 'those copies are'} not in what
            you see here. The app doesn't open, merge or delete {conflicts.length === 1 ? 'it' : 'them'}.
            This warning goes once {conflicts.length === 1 ? 'the file is' : 'the files are'} gone from
            the library folder.
          </p>
        </div>
      )}
      {copied && (
        <div className="database-copied" role="status">
          <span>
            Your database was copied into the library folder, to <code>{copied.to}</code>, so your sync
            tool can carry it. The old one is still at <code>{copied.from}</code> and is no longer used.
          </span>
          <button type="button" className="link-button" onClick={dismissCopy}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  )
}
