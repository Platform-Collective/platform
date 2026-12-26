// SPDX-License-Identifier: EPL-2.0

const { readFileSync } = jest.requireActual<{
  readFileSync: (path: string, encoding: 'utf8') => string
}>('node:fs')
const { dirname, join } = jest.requireActual<{
  dirname: (path: string) => string
  join: (...paths: string[]) => string
}>('node:path')
const { testPath } = expect.getState()

if (testPath === undefined) throw new Error('Jest did not provide the test path')
const listItem = readFileSync(join(dirname(testPath), '../components/list/ListItem.svelte'), 'utf8')

describe('ListItem Show more fields', () => {
  it('lets the open panel take up space in its row', () => {
    expect(listItem).toMatch(/\.compact-panel\.shown\s*\{[^}]*position:\s*static;/)
  })

  it('wraps the fields without horizontal scrolling', () => {
    expect(listItem).toMatch(/\.overflow-fields\s*\{[^}]*flex-wrap:\s*wrap;/)
    expect(listItem).not.toMatch(/compact-panel[^>]*>\s*<div class="scroll-box/)
  })

  it('gives each presenter its own non-shrinking field bounded by the panel width', () => {
    expect(listItem).toMatch(
      /\{#each showOverflow \? overflowFields : \[\] as attributeModel \(attributeModel\)\}\s*<div class="overflow-field">\s*<ListPresenter/
    )
    expect(listItem).toMatch(/\.overflow-field\s*\{[^}]*flex:\s*0 0 auto;[^}]*max-width:\s*100%;/)
  })

  it('truncates oversized link and date text within its field', () => {
    expect(listItem).toMatch(/:global\(a\),\s*:global\(\.datetime-button\)\s*\{[^}]*overflow:\s*hidden;/)
    expect(listItem).toMatch(/:global\(\.datetime-button\)\s*\{[^}]*text-overflow:\s*ellipsis;/)
  })
})
