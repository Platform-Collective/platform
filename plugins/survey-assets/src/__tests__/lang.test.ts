import { addStringsLoader, makeLocalesTest, translate, type IntlString } from '@hcengineering/platform'
import { surveyId } from '@hcengineering/survey'
import { loadLang } from '../lang'

it(
  'Locales are equale',
  makeLocalesTest((lang) => import(`../../lang/${lang}.json`))
)

it('does not introduce a language-dependent beta status', async () => {
  const languages = ['cs', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-br', 'pt', 'ru', 'tr', 'zh']
  addStringsLoader(surveyId, loadLang)

  const labels = await Promise.all(
    languages.map(async (lang) => await translate('survey:string:ConfigLabel' as IntlString, {}, lang, true))
  )

  expect(labels.filter((label) => /beta|bêta|测试版/iu.test(label))).toEqual([])
})
