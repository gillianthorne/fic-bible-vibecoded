import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseInline, parseParagraph, parseParagraphs } from '../src/renderer/src/markdown.js'
import { splitParagraphs } from '../src/main/prose.js'

const text = (t) => ({ type: 'text', text: t })

test('plain text is one text block, line breaks kept', () => {
  assert.deepEqual(parseParagraph('one two\nthree'), [{ type: 'text', lines: [[text('one two')], [text('three')]] }])
})

test('bold, italic and code inline', () => {
  assert.deepEqual(parseInline('a **b** *c* _d_ `e`'), [
    text('a '),
    { type: 'strong', children: [text('b')] },
    text(' '),
    { type: 'em', children: [text('c')] },
    text(' '),
    { type: 'em', children: [text('d')] },
    text(' '),
    { type: 'code', text: 'e' }
  ])
})

test('italic inside bold', () => {
  assert.deepEqual(parseInline('**a *b* c**'), [
    { type: 'strong', children: [text('a '), { type: 'em', children: [text('b')] }, text(' c')] }
  ])
})

test('markup inside code is left alone', () => {
  assert.deepEqual(parseInline('`**x**`'), [{ type: 'code', text: '**x**' }])
})

test('things that only look like markup are shown as typed', () => {
  for (const s of ['snake_case_name', '2 * 3 * 4', 'a lone * star', '** spaced **', 'unclosed *italic', 'a ` tick']) {
    assert.deepEqual(parseInline(s), [text(s)], s)
  }
})

test('raw HTML stays text', () => {
  assert.deepEqual(parseParagraph('<b>hi</b> <script>x</script>'), [
    { type: 'text', lines: [[text('<b>hi</b> <script>x</script>')]] }
  ])
})

test('a heading line followed by text stays in one paragraph as two blocks', () => {
  assert.deepEqual(parseParagraph('## Part *two*\nShe left.'), [
    { type: 'heading', level: 2, inlines: [text('Part '), { type: 'em', children: [text('two')] }] },
    { type: 'text', lines: [[text('She left.')]] }
  ])
})

test('# without a space is not a heading', () => {
  assert.deepEqual(parseParagraph('#hashtag'), [{ type: 'text', lines: [[text('#hashtag')]] }])
})

test('consecutive quote lines form one quote', () => {
  assert.deepEqual(parseParagraph('> one\n> two'), [{ type: 'quote', lines: [[text('one')], [text('two')]] }])
})

test('list lines keep their markers', () => {
  assert.deepEqual(parseParagraph('- a\n* b\n3. c'), [
    {
      type: 'list',
      items: [
        { marker: '-', inlines: [text('a')] },
        { marker: '*', inlines: [text('b')] },
        { marker: '3.', inlines: [text('c')] }
      ]
    }
  ])
})

test('a paragraph that is only a rule is a scene break', () => {
  for (const s of ['***', '---', '* * *', '___', '- - - -']) {
    assert.deepEqual(parseParagraph(s), [{ type: 'break' }], s)
  }
  assert.notDeepEqual(parseParagraph('**'), [{ type: 'break' }])
  assert.notDeepEqual(parseParagraph('text\n***'), [{ type: 'break' }])
})

test('one block list per counted paragraph: rendering never changes the count', () => {
  const file = '# Title\nFirst line.\n\n***\r\n\r\n> quoted\n- item\n\n\n\nlast'
  const paragraphs = splitParagraphs(file)
  assert.equal(paragraphs.length, 4)
  for (const p of paragraphs) assert.ok(parseParagraph(p).length >= 1)
})

test('task items have a checkbox, ticked or not; other brackets are text', () => {
  assert.deepEqual(parseParagraph('- [ ] pack\n- [x] *go*\n1. [X] three\n- [y] no\n- [ ]'), [
    {
      type: 'list',
      items: [
        { marker: '-', checked: false, inlines: [text('pack')] },
        { marker: '-', checked: true, inlines: [{ type: 'em', children: [text('go')] }] },
        { marker: '1.', checked: true, inlines: [text('three')] },
        { marker: '-', inlines: [text('[y] no')] },
        { marker: '-', checked: false, inlines: [] }
      ]
    }
  ])
})

test('a table: header, alignment from the rule row, body rows padded or cut to its width', () => {
  assert.deepEqual(parseParagraph('Cast\n| Name | Age | Team |\n|:-----|----:|:---:|\n| **Ryan** | 24 |\nno | pipes | here | extra'), [
    { type: 'text', lines: [[text('Cast')]] },
    {
      type: 'table',
      align: ['left', 'right', 'center'],
      header: [[text('Name')], [text('Age')], [text('Team')]],
      rows: [
        [[{ type: 'strong', children: [text('Ryan')] }], [text('24')], []],
        [[text('no')], [text('pipes')], [text('here')]]
      ]
    }
  ])
})

test('table rows without outer pipes, and an escaped pipe in a cell', () => {
  assert.deepEqual(parseParagraph('a | b\n--- | ---\nx \\| y | z'), [
    { type: 'table', align: [null, null], header: [[text('a')], [text('b')]], rows: [[[text('x | y')], [text('z')]]] }
  ])
})

test('things that only look like tables are text', () => {
  for (const s of ['a | b\n---', 'a | b\nc | d', 'a | b | c\n--- | ---', '| a |\n| -x- |']) {
    assert.equal(parseParagraph(s)[0].type, 'text', s)
  }
})

test('a fenced code block is kept as typed, fences left out, no markup read', () => {
  assert.deepEqual(parseParagraph('Before\n```js\n# not a heading\n  **x** | y\n```\nAfter'), [
    { type: 'text', lines: [[text('Before')]] },
    { type: 'code', lines: ['# not a heading', '  **x** | y'] },
    { type: 'text', lines: [[text('After')]] }
  ])
  assert.deepEqual(parseParagraph('~~~\na\n````\nb\n~~~'), [{ type: 'code', lines: ['a', '````', 'b'] }])
})

test('a code fence stays open across blank lines, without changing the paragraph count', () => {
  const paragraphs = splitParagraphs('```\none\n\n***\n\n- two\n```\nafter\n\n***')
  assert.equal(paragraphs.length, 4)
  assert.deepEqual(parseParagraphs(paragraphs), [
    [{ type: 'code', lines: ['one'] }],
    [{ type: 'code', lines: ['***'] }],
    [{ type: 'code', lines: ['- two'] }, { type: 'text', lines: [[text('after')]] }],
    [{ type: 'break' }]
  ])
})

test('a fence never closed runs to the end of the file', () => {
  assert.deepEqual(parseParagraphs(['```', 'a']), [[{ type: 'code', lines: [] }], [{ type: 'code', lines: ['a'] }]])
})

test('inline code with three backticks on one line is not a fence', () => {
  assert.equal(parseParagraph('``` `x` ```')[0].type, 'text')
})
