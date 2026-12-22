// SPDX-License-Identifier: EPL-2.0

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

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

  const { html } = ConnectApp.render()

  expect(html).toContain('Close this tab and return to Custom Product.')
})

test('uses a title placeholder in every calendar language', () => {
  const directory = join(__dirname, '../../../calendar-assets/lang')
  const languages = readdirSync(directory).filter((file) => file.endsWith('.json'))

  expect(languages.length).toBeGreaterThan(0)
  for (const language of languages) {
    const messages = JSON.parse(readFileSync(join(directory, language), 'utf8')) as {
      string: Record<string, string>
    }
    expect(messages.string.ReturnToHuly).toContain('{title}')
    expect(messages.string.ReturnToHuly).not.toContain('Huly')
  }
})
