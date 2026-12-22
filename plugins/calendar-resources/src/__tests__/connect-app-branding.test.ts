// SPDX-License-Identifier: EPL-2.0

interface SsrComponent {
  render: () => { html: string }
}

jest.mock(
  '@hcengineering/platform',
  () => ({
    getMetadata: (key: string) => (key === 'PlatformTitle' ? 'Custom Product' : undefined)
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/presentation',
  () => ({
    __esModule: true,
    default: { string: { Close: 'Close' } }
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/ui',
  () => ({
    __esModule: true,
    default: { metadata: { PlatformTitle: 'PlatformTitle' } },
    Label: jest.requireActual('./LabelMock.svelte').default,
    Button: jest.requireActual('./LabelMock.svelte').default
  }),
  { virtual: true }
)
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    string: {
      NotAllPermissions: 'NotAllPermissions',
      IntegrationFailed: 'IntegrationFailed',
      ConnectCalendar: 'ConnectCalendar',
      ConnectionSucceeded: 'ConnectionSucceeded',
      ReturnToHuly: 'Close this tab and return to {title}.'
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
