// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const editor = readFileSync(resolve(__dirname, '../components/templates/DraftIssueChildEditor.svelte'), 'utf8')

test('a bordered child template editor scrolls within a short viewport', () => {
  expect(editor).toMatch(/\.antiPopup\s*\{[^}]*max-height: calc\(100dvh - 2rem\);[^}]*overflow-y: auto;/)
})

test('child template actions wrap onto a separate row on mobile', () => {
  expect(editor).toMatch(/class="[^"]*\beditor-actions\b[^"]*"[^>]*>\s*<Button label=\{presentation.string.Cancel\}/)
  expect(editor).toMatch(/@media \(max-width: 600px\)[\s\S]*\.editor-properties\s*\{[^}]*flex-wrap: wrap;/)
  expect(editor).toMatch(/@media \(max-width: 600px\)[\s\S]*\.editor-actions\s*\{[^}]*width: 100%;/)
})
