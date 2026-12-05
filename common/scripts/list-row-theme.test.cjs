// SPDX-License-Identifier: EPL-2.0

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

test('shared list rows read inherited tokens with their original defaults', () => {
  const styles = readFileSync(join(__dirname, '../../packages/theme/styles/components.scss'), 'utf8')
  const rows = styles.split('\n.listGrid {')[1].split('\n.listGrid-container {')[0]

  assert.ok(rows.includes('height: var(--theme-list-row-height, 2.75rem);'), 'missing theme-list-row-height consumer')
  assert.ok(rows.includes('min-height: var(--theme-list-row-height, 2.75rem);'), 'missing theme-list-row-height consumer')
  assert.ok(rows.includes('var(--theme-list-row-padding-left, 0.75rem)'), 'missing theme-list-row-padding-left consumer')
  assert.ok(rows.includes('var(--theme-list-row-padding-right, 2.5rem)'), 'missing theme-list-row-padding-right consumer')
  assert.ok(rows.includes('var(--theme-list-row-compact-padding-right, 1.125rem)'), 'missing theme-list-row-compact-padding-right consumer')
})

test('the list row check counts added literals and permits defaults on inherited tokens', () => {
  const { countFixedDeclarations, getAddedLines } = require('./check-list-row-values.cjs')
  const lines = [
    '.listGrid {',
    '  height: 2rem;',
    '  width: 5rem;',
    '  color: #123;',
    '  padding: var(--row-padding, 1rem);',
    '  border-radius: .5em;',
    '}',
    '.listGrid-container {',
    '  height: 4rem;',
    '}'
  ]
  const diff = '@@ -4,0 +3,4 @@\n+  width: 5rem;\n+  color: #123;\n+  padding: var(--row-padding, 1rem);\n+  border-radius: .5em;\n@@ -8,0 +9 @@\n+  height: 4rem;'
  assert.deepEqual(countFixedDeclarations(lines, getAddedLines(diff)), [
    { line: 3, property: 'width' },
    { line: 4, property: 'color' },
    { line: 6, property: 'border-radius' }
  ])
})
