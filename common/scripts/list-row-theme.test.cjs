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
