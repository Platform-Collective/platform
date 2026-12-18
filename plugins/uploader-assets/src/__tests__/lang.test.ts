import { addStringsLoader, makeLocalesTest, translate, type IntlString } from '@hcengineering/platform'
import { uploaderId } from '@hcengineering/uploader'
import { loadLang } from '../lang'

it(
  'Locales are equale',
  makeLocalesTest((lang) => import(`../../lang/${lang}.json`))
)

it.each([
  [1, 'Przesyłanie pliku do'],
  [2, 'Przesyłanie 2 plików do'],
  [5, 'Przesyłanie 5 plików do']
])('formats the Polish upload message for %d files', async (files, expected) => {
  addStringsLoader(uploaderId, loadLang)
  await expect(translate('uploader:string:UploadingTo' as IntlString, { files }, 'pl', true)).resolves.toBe(expected)
})

it.each([
  [1, 'Hochladen von 1 Datei nach'],
  [2, 'Hochladen von 2 Dateien nach'],
  [5, 'Hochladen von 5 Dateien nach']
])('formats the German upload message for %d files', async (files, expected) => {
  addStringsLoader(uploaderId, loadLang)
  await expect(translate('uploader:string:UploadingTo' as IntlString, { files }, 'de', true)).resolves.toBe(expected)
})
