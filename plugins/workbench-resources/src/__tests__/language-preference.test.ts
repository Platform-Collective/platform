// SPDX-License-Identifier: EPL-2.0

/** @jest-environment jsdom */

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

async function flushPromises (): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

function selectedLocales (setLocale: jest.Mock): string[] {
  return setLocale.mock.calls.map(([locale]) => locale as string)
}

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
    jest.useRealTimers()
  })

  it('does not write an existing browser language when workbench loads', async () => {
    localStorage.setItem('lang', 'de')

    stopSync = syncLanguagePreference(ACCOUNT)
    await flushPromises()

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

    expect(selectedLocales(setLocale)).toEqual(['de', 'fr'])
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

  it('keeps the latest rapid selection when an older request finishes last', async () => {
    let finishFirst: () => void = () => {}
    const firstWrite = new Promise<void>((resolve) => {
      finishFirst = resolve
    })
    const setLocale = jest.fn().mockImplementation((locale: string) => {
      return locale === 'de' ? firstWrite : Promise.resolve()
    })
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    await broadcastEvent(LanguagePreferenceEvent, 'de')
    await broadcastEvent(LanguagePreferenceEvent, 'en')
    await flushPromises()
    expect(selectedLocales(setLocale)).toEqual(['de', 'en'])

    finishFirst()
    await firstWrite
    await flushPromises()

    expect(selectedLocales(setLocale)).toEqual(['de', 'en', 'en'])
  })

  it('retries a failed selection at most three times', async () => {
    jest.useFakeTimers()
    const setLocale = jest.fn().mockRejectedValue(new Error('unavailable'))
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    await broadcastEvent(LanguagePreferenceEvent, 'de')
    await flushPromises()
    expect(setLocale).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(250)
    expect(setLocale).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(250)
    expect(setLocale).toHaveBeenCalledTimes(3)
    await jest.advanceTimersByTimeAsync(1000)

    expect(setLocale).toHaveBeenCalledTimes(3)
  })

  it('does not leave a retry pending after teardown', async () => {
    jest.useFakeTimers()
    const setLocale = jest.fn().mockRejectedValue(new Error('unavailable'))
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    await broadcastEvent(LanguagePreferenceEvent, 'de')
    await flushPromises()
    stopSync()
    stopSync = undefined
    await jest.advanceTimersByTimeAsync(1000)

    expect(setLocale).toHaveBeenCalledTimes(1)
  })

  it('does not retry a pending selection after an account change', async () => {
    jest.useFakeTimers()
    const setLocale = jest.fn().mockRejectedValue(new Error('unavailable'))
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    await broadcastEvent(LanguagePreferenceEvent, 'de')
    await flushPromises()
    mockGetCurrentAccount.mockReturnValue({ uuid: SECOND_ACCOUNT })
    token = 'second-token'
    await jest.advanceTimersByTimeAsync(1000)

    expect(setLocale).toHaveBeenCalledTimes(1)
  })

  it('reapplies a newer tab selection when the older request completes last', async () => {
    let finishFirst: () => void = () => {}
    const firstWrite = new Promise<void>((resolve) => {
      finishFirst = resolve
    })
    const setLocale = jest.fn().mockImplementation((locale: string) => {
      return locale === 'de' ? firstWrite : Promise.resolve()
    })
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    stopSync = syncLanguagePreference(ACCOUNT)

    await broadcastEvent(LanguagePreferenceEvent, 'de')
    await setLocale('en')
    const newerChoice = {
      account: ACCOUNT,
      locale: 'en',
      selectedAt: Date.now() + 1000,
      tabId: 'second-tab',
      sequence: 1
    }
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: `workbench-language-preference:${ACCOUNT}`,
        newValue: JSON.stringify(newerChoice)
      })
    )
    finishFirst()
    await firstWrite
    await flushPromises()

    expect(selectedLocales(setLocale)).toEqual(['de', 'en', 'en'])
  })
})
