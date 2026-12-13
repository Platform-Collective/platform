import { makeLocalesTest } from '@hcengineering/platform'
import { loadLang } from '../lang'

it(
  'Locales are equale',
  makeLocalesTest((lang) => import(`../../lang/${lang}.json`))
)

it('identifies the read-only role as a guest in the English role picker', async () => {
  const { string } = await loadLang('en')
  if (typeof string !== 'object') throw new Error('Expected the English string catalog')
  expect(string.ReadonlyGuest).toBe('Read-only guest')
  expect(string.ReadonlyGuest).not.toBe(string.Guest)
})
