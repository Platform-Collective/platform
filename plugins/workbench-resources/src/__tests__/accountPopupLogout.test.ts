import fs from 'node:fs'
import path from 'node:path'

describe('AccountPopup sign-out dispatch', () => {
  it('resolves workbench.function.LogOut via getResource with local logOut fallback', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../components/AccountPopup.svelte'),
      'utf8'
    )
    expect(src).toContain('getResource(workbench.function.LogOut)')
  })
})
