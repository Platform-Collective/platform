import fs from 'node:fs'
import path from 'node:path'

describe('DropdownLabelsPopupIntl search translation', () => {
  it('forwards fallback component params when translating items for searchMap', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../components/DropdownLabelsPopupIntl.svelte'),
      'utf8'
    )
    expect(src).toContain('translate(item.label, item.params ?? params, lang)')
  })
})
