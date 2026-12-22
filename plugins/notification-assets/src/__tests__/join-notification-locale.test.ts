// SPDX-License-Identifier: EPL-2.0

import { notificationId } from '@hcengineering/notification'
import { addStringsLoader, translate, type IntlString } from '@hcengineering/platform'

import { loadLang } from '../lang'

const locales = ['cs', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-br', 'pt', 'ru', 'tr', 'zh']
const messages = [
  'SpaceJoinRequestHeader',
  'SpaceJoinRequestMessage',
  'SpaceJoinRequestWithNote',
  'SpaceJoinAccepted',
  'SpaceJoinRejected',
  'SpaceJoinOwnerJoined'
]

beforeAll(() => {
  addStringsLoader(notificationId, loadLang)
})

it.each(locales)('formats the supplied join notification strings in %s', async (locale) => {
  const { string } = await loadLang(locale)
  const params = { person: 'Example Person', space: 'Example Project', note: 'Example note' }

  for (const key of messages) {
    expect(string).toHaveProperty(key, expect.any(String))
    const id = `${notificationId}:string:${key}` as IntlString
    const rendered = await translate(id, params, locale, true)

    expect(rendered).not.toBe(id)
    expect(rendered.trim()).not.toBe('')
    if (key !== 'SpaceJoinRequestHeader') {
      expect(rendered).toContain(params.space)
    }
  }
})
