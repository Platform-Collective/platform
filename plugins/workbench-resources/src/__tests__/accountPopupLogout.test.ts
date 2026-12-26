import fs from 'node:fs'
import path from 'node:path'

describe('AccountPopup sign-out dispatch', () => {
  it('uses shared logOut helper from @hcengineering/workbench', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../components/AccountPopup.svelte'), 'utf8')
    expect(src).toContain("import { logOut } from '@hcengineering/workbench'")
    expect(src).not.toContain("import { logOut } from '../utils'")
  })
})
