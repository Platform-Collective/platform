// SPDX-License-Identifier: EPL-2.0

import cs from '../../../calendar-assets/lang/cs.json'
import de from '../../../calendar-assets/lang/de.json'
import en from '../../../calendar-assets/lang/en.json'
import es from '../../../calendar-assets/lang/es.json'
import fr from '../../../calendar-assets/lang/fr.json'
import it from '../../../calendar-assets/lang/it.json'
import ja from '../../../calendar-assets/lang/ja.json'
import ko from '../../../calendar-assets/lang/ko.json'
import pl from '../../../calendar-assets/lang/pl.json'
import ptBr from '../../../calendar-assets/lang/pt-br.json'
import pt from '../../../calendar-assets/lang/pt.json'
import ru from '../../../calendar-assets/lang/ru.json'
import tr from '../../../calendar-assets/lang/tr.json'
import zh from '../../../calendar-assets/lang/zh.json'

interface SsrComponent {
  render: () => { html: string }
}

jest.mock('@hcengineering/platform', () => ({
  getMetadata: (key: string) => key === 'PlatformTitle' ? 'Custom Product' : undefined
}), { virtual: true })
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { Close: 'Close' } }
}), { virtual: true })
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { metadata: { PlatformTitle: 'PlatformTitle' } },
  Label: jest.requireActual('./LabelMock.svelte').default,
  Button: jest.requireActual('./LabelMock.svelte').default
}), { virtual: true })
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    string: {
      NotAllPermissions: 'NotAllPermissions',
      IntegrationFailed: 'IntegrationFailed',
      ConnectCalendar: 'ConnectCalendar',
      ConnectionSucceeded: 'ConnectionSucceeded',
      ReturnToHuly: 'ReturnToHuly'
    }
  }
}))

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { search: '', origin: 'https://calendar.example' }, opener: null }
  })
})

afterAll(() => {
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, 'window')
  } else {
    Object.defineProperty(globalThis, 'window', originalWindow)
  }
})

test('renders the configured platform title in the return message', async () => {
  const { default: ConnectApp } = await import('../components/ConnectApp.svelte')

  const { html } = (ConnectApp as unknown as SsrComponent).render()

  expect(html).toContain('Close this tab and return to Custom Product.')
})

test('uses a title placeholder in every calendar language', () => {
  const languages = [cs, de, en, es, fr, it, ja, ko, pl, ptBr, pt, ru, tr, zh]

  expect(languages.length).toBe(14)
  for (const messages of languages) {
    expect(messages.string.ReturnToHuly).toContain('{title}')
    expect(messages.string.ReturnToHuly).not.toContain('Huly')
  }
})
