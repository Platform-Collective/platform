import { resolveBrandingPathname } from '../index'

describe('resolveBrandingPathname', () => {
  it('extracts lowercase pathname from relative and absolute BRANDING_URL values', () => {
    expect(resolveBrandingPathname('/branding.json')).toBe('/branding.json')
    expect(resolveBrandingPathname('/Brand/Branding.JSON?v=1')).toBe('/brand/branding.json')
    expect(resolveBrandingPathname('https://example.com/custom/branding.json')).toBe('/custom/branding.json')
  })

  it('returns undefined for empty, undefined, or root-only paths', () => {
    expect(resolveBrandingPathname(undefined)).toBeUndefined()
    expect(resolveBrandingPathname('   ')).toBeUndefined()
    expect(resolveBrandingPathname('/')).toBeUndefined()
    expect(resolveBrandingPathname('https://example.com')).toBeUndefined()
  })
})
