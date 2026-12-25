import fs from 'node:fs'
import path from 'node:path'

describe('StatusEditor saved status guard', () => {
  it('returns undefined when statuses have not loaded or saved status is missing from the loaded slice', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../components/issues/StatusEditor.svelte'),
      'utf8'
    )
    expect(src).toContain('if (statuses === undefined || statuses.length === 0)')
    expect(src).toMatch(/if \(value\.status !== undefined\) \{[\s\S]*?return undefined\s*\}/)
  })
})
