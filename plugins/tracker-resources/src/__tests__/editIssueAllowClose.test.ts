import fs from 'node:fs'
import path from 'node:path'

describe('EditIssue embedded allowClose prop', () => {
  it('exposes optional allowClose prop and forwards !embedded || allowClose to Panel', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../components/issues/edit/EditIssue.svelte'),
      'utf8'
    )
    expect(src).toContain('export let allowClose: boolean = false')
    expect(src).toContain('allowClose={!embedded || allowClose}')
  })
})
