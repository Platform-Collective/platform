/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tick } from 'svelte'
import ConnectApp from '../components/ConnectApp.svelte'

jest.mock('@hcengineering/platform', () => ({
  getMetadata: (key: string) => key === 'PlatformTitle' ? 'Custom Product' : undefined
}))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { Close: 'Close' } }
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { metadata: { PlatformTitle: 'PlatformTitle' } },
  Label: jest.requireActual('./LabelMock.svelte').default,
  Button: jest.requireActual('./LabelMock.svelte').default
}))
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

test('renders the configured platform title in the return message', async () => {
  const component = new ConnectApp({ target: document.body })
  await tick()

  expect(document.body.textContent).toContain('Close this tab and return to Custom Product.')

  component.$destroy()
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
