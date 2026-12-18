import { addStringsLoader, makeLocalesTest, translate, type IntlString } from '@hcengineering/platform'
import { trainingId } from '@hcengineering/training'
import { loadLang } from '../lang'

it(
  'Locales are equale',
  makeLocalesTest((lang) => import(`../../lang/${lang}.json`))
)

it.each([
  [1, 'Próba 1/3'],
  [2, 'Próba 2/3'],
  [5, 'Próba 5/3']
])('formats the Polish training attempt for index %d', async (index, expected) => {
  addStringsLoader(trainingId, loadLang)
  await expect(
    translate('training:string:TrainingRequestAttempt' as IntlString, { index, total: 3 }, 'pl', true)
  ).resolves.toBe(expected)
})
