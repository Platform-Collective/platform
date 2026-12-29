import { makeLocalesTest } from '@hcengineering/platform'

it(
  'Locales are equale',
  makeLocalesTest((lang) => import(`../../lang/${lang}.json`))
)

it('uses a title placeholder in every calendar language', async () => {
  const languages = ['cs', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-br', 'pt', 'ru', 'tr', 'zh']

  for (const lang of languages) {
    const messages = await import(`../../lang/${lang}.json`)
    expect(messages.string.ReturnToHuly).toContain('{title}')
    expect(messages.string.ReturnToHuly).not.toContain('Huly')
  }
})
