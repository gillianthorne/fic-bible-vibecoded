// Renders one counted paragraph's text as React elements, from the plain
// data parseParagraph (or one entry of parseParagraphs) returns. Text goes in as text nodes only, so a file
// can never inject markup.

function Inlines({ nodes }) {
  return nodes.map((n, i) => {
    if (n.type === 'text') return n.text
    if (n.type === 'code') return <code key={i}>{n.text}</code>
    const Tag = n.type === 'strong' ? 'strong' : 'em'
    return (
      <Tag key={i}>
        <Inlines nodes={n.children} />
      </Tag>
    )
  })
}

function Lines({ lines }) {
  return lines.map((line, i) => (
    <span key={i}>
      {i > 0 && <br />}
      <Inlines nodes={line} />
    </span>
  ))
}

// A list item's marker as typed, or for a task item a checkbox in place
// of a bullet (a number is kept before it). The checkbox only shows the
// file: it can't be ticked here, since the viewer never writes.
function ListMarker({ item }) {
  if (item.checked === undefined) return <span className="prose-list-marker">{item.marker}</span>
  return (
    <>
      {/\d/.test(item.marker) && <span className="prose-list-marker">{item.marker}</span>}
      <input type="checkbox" className="prose-task" checked={item.checked} disabled aria-label={item.checked ? 'Done' : 'Not done'} />
    </>
  )
}

function Block({ block }) {
  switch (block.type) {
    case 'break':
      return <hr className="prose-break" />
    case 'heading': {
      const Tag = `h${Math.min(block.level + 1, 6)}`
      return (
        <Tag className="prose-heading">
          <Inlines nodes={block.inlines} />
        </Tag>
      )
    }
    case 'quote':
      return (
        <blockquote>
          <Lines lines={block.lines} />
        </blockquote>
      )
    case 'list':
      return (
        <ul className="prose-list">
          {block.items.map((item, i) => (
            <li key={i}>
              <ListMarker item={item} /> <Inlines nodes={item.inlines} />
            </li>
          ))}
        </ul>
      )
    case 'table':
      return (
        <div className="prose-table-frame">
          <table className="prose-table">
            <thead>
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i} style={{ textAlign: block.align[i] ?? undefined }}>
                    <Inlines nodes={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i} style={{ textAlign: block.align[i] ?? undefined }}>
                      <Inlines nodes={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'code':
      return (
        <pre className="prose-code">
          <code>{block.lines.join('\n')}</code>
        </pre>
      )
    default:
      return (
        <p>
          <Lines lines={block.lines} />
        </p>
      )
  }
}

export default function Markdown({ blocks }) {
  return blocks.map((block, i) => <Block key={i} block={block} />)
}
