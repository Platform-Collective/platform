// SPDX-License-Identifier: EPL-2.0

import { type BrandingTheme, resolveBrandingTheme } from '..'

const themes: BrandingTheme[] = [
  { id: 'contrast', label: 'High contrast', href: '/themes/contrast.css' },
  { id: 'compact', label: 'Compact', href: '/themes/compact.css' }
]

describe('resolveBrandingTheme', () => {
  it('resolves a selected theme from the catalog', () => {
    expect(resolveBrandingTheme(themes, 'compact')).toEqual({
      id: 'compact',
      label: 'Compact',
      href: '/themes/compact.css'
    })
  })

  it('uses the default appearance when no theme is selected', () => {
    expect(resolveBrandingTheme(themes, undefined)).toBeUndefined()
    expect(resolveBrandingTheme(themes, null)).toBeUndefined()
    expect(resolveBrandingTheme(themes, '')).toBeUndefined()
  })

  it('uses the default appearance when the selected theme is no longer configured', () => {
    expect(resolveBrandingTheme(themes, 'removed')).toBeUndefined()
  })

  it('uses the default appearance without a catalog', () => {
    expect(resolveBrandingTheme(undefined, 'contrast')).toBeUndefined()
    expect(resolveBrandingTheme([], 'contrast')).toBeUndefined()
  })
})
