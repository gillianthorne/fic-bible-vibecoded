// A small markdown renderer for the prose viewer, split into a pure parser
// (here, tested with plain `node --test`) and a component that turns its
// output into React elements (Markdown.jsx).
//
// It renders ONE paragraph at a time. Paragraphs are cut out of the file
// by splitParagraphs in src/main/prose.js before they get here, so the
// numbered blocks on screen are exactly the counted paragraphs. Nothing in
// here may merge or split paragraphs; it only styles lines within one.
//
// Supported, deliberately little:
//   # heading            (levels 1-6, one line)
//   > quote              (consecutive quote lines form one quote)
//   - item, * item, 1. item  (list lines, marker kept as typed)
//   - [ ] task, - [x] done   (a list item with a checkbox, shown only)
//   | a | b |            (a table: a header row, then a |---|---| row,
//   |---|---|             then body rows, all in one paragraph)
//   ```                  (a fenced code block, ``` or ~~~, shown as typed)
//   ***, ---, * * *, ___ (a paragraph that is only this is a scene break)
//   **bold**, *italic*, _italic_, `code`
// Everything else, raw HTML included, is shown as typed. The output is
// plain data, never HTML, so nothing in a file can become markup.
//
// A fenced code block may have blank lines in it, which cut it into
// several counted paragraphs. parseParagraphs carries the open fence from
// one paragraph to the next, so each piece still shows as code; the count
// is never changed.

const BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/
const QUOTE = /^>[ \t]?(.*)$/
const LIST = /^[ \t]*([-*+]|\d{1,9}[.)])[ \t]+(.*)$/
const TASK = /^\[([ xX])\](?:[ \t]+(.*))?$/
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/
const RULE_CELL = /^:?-+:?$/

// Each alternative is one inline form; the first match in the text wins.
const INLINE = new RegExp(
  [
    '`([^`]+)`', // 1: code
    '\\*\\*(?=\\S)(.+?)(?<=\\S)\\*\\*', // 2: bold
    '\\*(?=[^\\s*])(.+?)(?<=[^\\s*])\\*', // 3: italic with *
    '(?<![\\p{L}\\p{N}])_(?=[^\\s_])(.+?)(?<=[^\\s_])_(?![\\p{L}\\p{N}])' // 4: italic with _
  ].join('|'),
  'gu'
)

// Text -> list of inline nodes: { type: 'text' | 'code', text } or
// { type: 'strong' | 'em', children }.
export function parseInline(text) {
  const nodes = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) nodes.push({ type: 'text', text: text.slice(last, m.index) })
    if (m[1] !== undefined) nodes.push({ type: 'code', text: m[1] })
    else if (m[2] !== undefined) nodes.push({ type: 'strong', children: parseInline(m[2]) })
    else nodes.push({ type: 'em', children: parseInline(m[3] ?? m[4]) })
    last = m.index + m[0].length
  }
  if (last < text.length) nodes.push({ type: 'text', text: text.slice(last) })
  return nodes
}

function classify(line) {
  let m
  if ((m = HEADING.exec(line))) return { type: 'heading', level: m[1].length, inlines: parseInline(m[2]) }
  if ((m = QUOTE.exec(line))) return { type: 'quote', line: parseInline(m[1]) }
  if ((m = LIST.exec(line))) {
    const task = TASK.exec(m[2])
    const item = task
      ? { marker: m[1], checked: task[1] !== ' ', inlines: parseInline(task[2] ?? '') }
      : { marker: m[1], inlines: parseInline(m[2]) }
    return { type: 'list', item }
  }
  return { type: 'text', line: parseInline(line) }
}

// ---- Fences -----------------------------------------------------------

// The fence a line opens, as { char, length }, or null. A backtick
// fence's info string ("```js") may not hold a backtick, so ``` `x` ```
// on one line stays inline code.
function openFence(line) {
  const m = FENCE.exec(line)
  if (!m || (m[1][0] === '`' && m[2].includes('`'))) return null
  return { char: m[1][0], length: m[1].length }
}

// Whether a line closes the given fence: the same character, at least as
// many, and nothing after but spaces.
function closesFence(line, fence) {
  const m = FENCE.exec(line)
  return Boolean(m && m[1][0] === fence.char && m[1].length >= fence.length && m[2].trim() === '')
}

// ---- Tables -----------------------------------------------------------

// A table row's cells, split at each pipe not escaped as \|, with the
// pipes at either end dropped.
function splitRow(line) {
  let row = line.trim()
  if (row.startsWith('|')) row = row.slice(1)
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1)
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

function alignment(cell) {
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return null
}

// If lines[i] starts a table (a header row with a pipe, then a rule row
// with a pipe and as many cells, each dashes with optional colons for
// alignment, so a plain --- is never one), the table block and the index after its last row;
// otherwise null. Body rows run while lines have a pipe in them; each has
// as many cells as the header, padded with empty ones or cut short.
function readTable(lines, i) {
  const ruleLine = lines[i + 1]
  if (!lines[i].includes('|') || ruleLine === undefined || !ruleLine.includes('|')) return null
  const header = splitRow(lines[i])
  const rule = splitRow(ruleLine)
  if (rule.length !== header.length || !rule.every((cell) => RULE_CELL.test(cell))) return null
  const width = header.length
  const cells = (row) => Array.from({ length: width }, (_, k) => parseInline(row[k] ?? ''))
  const rows = []
  let j = i + 2
  for (; j < lines.length && lines[j].includes('|'); j++) rows.push(cells(splitRow(lines[j])))
  return { block: { type: 'table', align: rule.map(alignment), header: cells(header), rows }, next: j }
}

// ---- Paragraphs -------------------------------------------------------

// One paragraph (as returned by splitParagraphs) -> list of blocks:
//   { type: 'break' }
//   { type: 'heading', level, inlines }
//   { type: 'quote', lines: [inlines] }
//   { type: 'list', items: [{ marker, inlines }] }   a task item also
//                                                    has checked: boolean
//   { type: 'table', align: [null | 'left' | 'center' | 'right'],
//     header: [inlines], rows: [[inlines]] }
//   { type: 'code', lines: [string] }     as typed, fence lines left out
//   { type: 'text', lines: [inlines] }   line breaks within it are kept
//
// fence is the code fence still open from the paragraph before, if any.
// Use parseParagraphs for a whole file, which tracks that for you.
export function parseParagraph(paragraph, fence = null) {
  return parse(paragraph, fence).blocks
}

// Every paragraph of one file, in order -> one list of blocks per
// paragraph, as parseParagraph, with code fences carried across the
// blank lines between paragraphs.
export function parseParagraphs(paragraphs) {
  let fence = null
  return paragraphs.map((paragraph) => {
    const result = parse(paragraph, fence)
    fence = result.fence
    return result.blocks
  })
}

function parse(paragraph, fence) {
  if (!fence && BREAK.test(paragraph.trim())) return { blocks: [{ type: 'break' }], fence: null }

  const blocks = []
  const lines = paragraph.split('\n')
  // A paragraph that starts inside a fence starts with its code.
  if (fence) blocks.push({ type: 'code', lines: [] })

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const prev = blocks[blocks.length - 1]

    if (fence) {
      if (closesFence(line, fence)) fence = null
      else prev.lines.push(line)
      continue
    }
    const opened = openFence(line)
    if (opened) {
      fence = opened
      blocks.push({ type: 'code', lines: [] })
      continue
    }
    const table = readTable(lines, i)
    if (table) {
      blocks.push(table.block)
      i = table.next - 1
      continue
    }

    const c = classify(line)
    if (c.type === 'heading') blocks.push(c)
    else if (c.type === 'list') {
      if (prev?.type === 'list') prev.items.push(c.item)
      else blocks.push({ type: 'list', items: [c.item] })
    } else if (prev?.type === c.type) prev.lines.push(c.line)
    else blocks.push({ type: c.type, lines: [c.line] })
  }
  return { blocks, fence }
}
