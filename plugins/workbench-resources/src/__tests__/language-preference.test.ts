// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import type { AccountUuid } from '@hcengineering/core'
import { broadcastEvent, getMetadata } from '@hcengineering/platform'
import { LanguagePreferenceEvent } from '@hcengineering/theme'
import { syncLanguagePreference } from '../language-preference'

jest.mock('@hcengineering/account-client', () => ({ getClient: jest.fn() }))
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/login', () => ({
  __esModule: true,
  default: { metadata: { AccountsUrl: 'login:metadata:AccountsUrl' } }
}))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { Token: 'presentation:metadata:Token' } }
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: jest.fn()
}))

const ACCOUNT = 'first-account' as AccountUuid
const SECOND_ACCOUNT = 'second-account' as AccountUuid
const mockGetCurrentAccount = jest.fn()

jest.mock('@hcengineering/core', () => ({
  ...jest.requireActual('@hcengineering/core'),
  getCurrentAccount: () => mockGetCurrentAccount()
}))

describe('language preference synchronization', () => {
  let token = 'first-token'
  let stopSync: (() => void) | undefined

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    token = 'first-token'
    mockGetCurrentAccount.mockReturnValue({ uuid: ACCOUNT })
    jest.mocked(getMetadata).mockImplementation((key: string) => {
      if (key.includes('AccountsUrl')) return 'https://accounts.example.test'
      if (key.includes('Token')) return token
    })
    jest.mocked(getClient).mockReturnValue({
      setLocale: jest.fn().mockResolvedValue(undefined)
    } as unknown as ReturnType<typeof getClient>)
  })

  afterEach(() => {
    stopSync?.()
    stopSync = undefined
  })

  it('does not write an existing browser language when workbench loads', async () => {
    localStorage.setItem('lang', 'de')

    stopSync = syncLanguagePreference(ACCOUNT)
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(getClient).not.toHaveBeenCalled()
  })

  it('does not write a selection made before sign-in', async () => {
    await broadcastEvent(LanguagePreferenceEvent, 'de')

    expect(getClient).not.toHaveBeenCalled()
  })

  it('saves only explicit selections for the active account session', async () => {
    const setLocale = jest.fn().mockResolvedValue(undefined)
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    await broadcastEvent(LanguagePreferenceEvent, 'de')
    stopSync()
    stopSync = syncLanguagePreference(SECOND_ACCOUNT)
    token = 'second-token'
    mockGetCurrentAccount.mockReturnValue({ uuid: SECOND_ACCOUNT })
    await broadcastEvent(LanguagePreferenceEvent, 'fr')

    expect(setLocale.mock.calls).toEqual([['de'], ['fr']])
    expect(jest.mocked(getClient).mock.calls).toEqual([
      ['https://accounts.example.test', 'first-token'],
      ['https://accounts.example.test', 'second-token']
    ])
  })

  it('ignores selections after the session ends', async () => {
    const setLocale = jest.fn().mockResolvedValue(undefined)
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    stopSync()
    stopSync = undefined
    await broadcastEvent(LanguagePreferenceEvent, 'de')

    expect(setLocale).not.toHaveBeenCalled()
  })
})
