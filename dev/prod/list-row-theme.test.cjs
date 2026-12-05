// SPDX-License-Identifier: EPL-2.0

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

test('shared list rows read inherited tokens with their original defaults', () => {
  const styles = readFileSync(join(__dirname, '../../packages/theme/styles/components.scss'), 'utf8')
  const rows = styles.split('\n.listGrid {')[1].split('\n.listGrid-container {')[0]

  assert.ok(/^\s*height: var\(--theme-list-row-height, 2\.75rem\);$/m.test(rows), 'missing theme-list-row-height consumer')
  assert.ok(rows.includes('min-height: var(--theme-list-row-height, 2.75rem);'), 'missing theme-list-row-height consumer')
  assert.ok(rows.includes('var(--theme-list-row-padding-left, 0.75rem)'), 'missing theme-list-row-padding-left consumer')
  assert.ok(rows.includes('var(--theme-list-row-padding-right, 2.5rem)'), 'missing theme-list-row-padding-right consumer')
  assert.ok(rows.includes('var(--theme-list-row-compact-padding-right, 1.125rem)'), 'missing theme-list-row-compact-padding-right consumer')
})

test('the list row check counts added literals and permits defaults on inherited tokens', () => {
  const { countFixedDeclarations, getAddedLines } = require('./check-list-row-values.cjs')
  const styles = [
    '.listGrid {',
    '  height: 2rem;',
    '  width: 5pt;',
    '  color: red;',
    '  padding: var(--row-padding, calc(1rem + 2px));',
    '  background-color: var(--row-color, rgb(0 0 0));',
    '  border-radius:',
    '    .5em;',
    '}',
    '.listGrid-container {',
    '  height: 4rem;',
    '  .listGrid {',
    '    min-height: calc(var(--row-height, 2rem) + 1px);',
    '  }',
    '}'
  ].join('\n')
  const diff = '@@ -4,0 +3,4 @@\n+  width: 5pt;\n+  color: red;\n+  padding: var(--row-padding, calc(1rem + 2px));\n+  background-color: var(--row-color, rgb(0 0 0));\n@@ -8,0 +8 @@\n+    .5em;\n@@ -11,0 +11 @@\n+  height: 4rem;\n@@ -13,0 +13 @@\n+    min-height: calc(var(--row-height, 2rem) + 1px);'
  assert.deepEqual(countFixedDeclarations(styles, getAddedLines(diff)), [
    { line: 3, property: 'width' },
    { line: 4, property: 'color' },
    { line: 8, property: 'border-radius' },
    { line: 13, property: 'min-height' }
  ])
})

test('the list row check distinguishes CSS colour keywords from other words', () => {
  const { countFixedDeclarations } = require('./check-list-row-values.cjs')
  const styles = [
    '.listGrid {',
    '  border: thin solid red;',
    '  background: linear-gradient(rebeccapurple, blue);',
    '  background: repeat;',
    '  height: 1e2px;',
    '  border-inline-start: solid #f00;',
    '  border-block-end: solid red;',
    '}'
  ].join('\n')
  assert.deepEqual(countFixedDeclarations(styles, new Set([2, 3, 4, 5, 6, 7])), [
    { line: 2, property: 'border' },
    { line: 3, property: 'background' },
    { line: 5, property: 'height' },
    { line: 6, property: 'border-inline-start' },
    { line: 7, property: 'border-block-end' }
  ])
})
