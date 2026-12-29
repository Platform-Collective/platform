/**
 * SPDX-License-Identifier: EPL-2.0
 * @jest-environment jsdom
 */

import type { AccountUuid } from '@hcengineering/core'

const mockGetClient = jest.fn()
const mockGetMetadata = jest.fn()
const mockGetCurrentAccount = jest.fn()

jest.mock('@hcengineering/account-client', () => ({ getClient: mockGetClient }))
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
  getMetadata: (...args: unknown[]) => mockGetMetadata(...args)
}))
jest.mock('@hcengineering/core', () => ({
  getCurrentAccount: () => mockGetCurrentAccount()
}))

const ACCOUNT = 'first-account' as AccountUuid
const SECOND_ACCOUNT = 'second-account' as AccountUuid
const LOCK_NAME = `workbench-language-preference-${ACCOUNT}`
const lockQueues = new Map<string, Promise<void>>()
const mockRequestLock = jest.fn(async (name: string, callback: () => Promise<void>): Promise<void> => {
  const previous = lockQueues.get(name) ?? Promise.resolve()
  const result = previous.then(callback)
  lockQueues.set(
    name,
    result.catch(() => {})
  )
  await result
})

interface TestTab {
  select: (locale: string) => Promise<void>
  stop: () => void
}

const tabs: TestTab[] = []

async function createTab (account: AccountUuid = ACCOUNT): Promise<TestTab> {
  let loaded: TestTab | undefined
  await jest.isolateModulesAsync(async () => {
    const { syncLanguagePreference } = await import('../language-preference')
    const { broadcastEvent, LanguagePreferenceEvent } = await import('@hcengineering/platform')
    loaded = {
      select: async (locale) => {
        await broadcastEvent(LanguagePreferenceEvent, locale)
      },
      stop: syncLanguagePreference(account)
    }
  })
  if (loaded === undefined) throw new Error('The tab did not load')
  tabs.push(loaded)
  return loaded
}

function mockClient (setLocale: jest.Mock): void {
  mockGetClient.mockReturnValue({ setLocale })
}

function useDelayedServer (delays: Record<string, number>): { setLocale: jest.Mock, state: { locale?: string } } {
  const state: { locale?: string } = {}
  const setLocale = jest.fn(async (locale: string, signal?: AbortSignal): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        state.locale = locale
        resolve()
      }, delays[locale] ?? 0)
      signal?.addEventListener(
        'abort',
        () => {
          reject(new Error('aborted'))
        },
        { once: true }
      )
    })
  })
  mockClient(setLocale)
  return { setLocale, state }
}

async function settle (): Promise<void> {
  await jest.advanceTimersByTimeAsync(0)
}

describe('language preference synchronization', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    lockQueues.clear()
    localStorage.clear()
    mockGetCurrentAccount.mockReturnValue({ uuid: ACCOUNT })
    mockGetMetadata.mockImplementation((key: string) => {
      if (key.includes('AccountsUrl')) return 'https://accounts.example.test'
      if (key.includes('Token')) return 'first-token'
    })
    mockClient(jest.fn().mockResolvedValue(undefined))
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: mockRequestLock }
    })
  })

  afterEach(() => {
    while (tabs.length > 0) tabs.pop()?.stop()
    jest.useRealTimers()
  })

  it('does not write a browser language when the workbench loads', async () => {
    localStorage.setItem('lang', 'de')
    const setLocale = jest.fn().mockResolvedValue(undefined)
    mockClient(setLocale)

    await createTab()
    await settle()

    expect(setLocale).not.toHaveBeenCalled()
  })

  it('serializes rapid selections and saves the latest language', async () => {
    const { setLocale, state } = useDelayedServer({ de: 20, en: 5 })
    const tab = await createTab()

    await tab.select('de')
    await tab.select('en')
    await jest.advanceTimersByTimeAsync(100)

    expect(setLocale.mock.calls.map(([locale]) => locale)).toEqual(['de', 'en'])
    expect(state.locale).toBe('en')
  })

  it('serializes selections from two tabs through the shared account lock', async () => {
    const { state } = useDelayedServer({ de: 20, en: 5 })
    const first = await createTab()
    const second = await createTab()

    await first.select('de')
    await second.select('en')
    await jest.advanceTimersByTimeAsync(100)

    expect(mockRequestLock).toHaveBeenCalledTimes(2)
    expect(mockRequestLock).toHaveBeenCalledWith(LOCK_NAME, expect.any(Function))
    expect(state.locale).toBe('en')
  })

  it('saves German again when Automatic resolves to German after another tab saved English', async () => {
    const { setLocale, state } = useDelayedServer({})
    const first = await createTab()
    const second = await createTab()

    await first.select('de')
    await settle()
    await second.select('en')
    await settle()
    expect(state.locale).toBe('en')

    // The German browser resolves the first tab's Automatic selection to German.
    await first.select('de')
    await settle()

    expect(state.locale).toBe('de')
    expect(setLocale.mock.calls).toEqual([['de'], ['en'], ['de']])
  })

  it('only writes the latest of two selections waiting for the account lock', async () => {
    const { setLocale, state } = useDelayedServer({})
    let releaseLock: () => void = () => {}
    const blocked = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const blocking = mockRequestLock(LOCK_NAME, async () => {
      await blocked
    })
    const first = await createTab()
    const second = await createTab()

    await first.select('de')
    await second.select('en')
    expect(setLocale).not.toHaveBeenCalled()
    releaseLock()
    await blocking
    await settle()

    expect(state.locale).toBe('en')
    expect(setLocale.mock.calls).toEqual([['en']])
  })

  it('discards a queued selection after an account change', async () => {
    const setLocale = jest.fn().mockResolvedValue(undefined)
    mockClient(setLocale)
    let releaseLock: () => void = () => {}
    const blocked = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const blocking = mockRequestLock(LOCK_NAME, async () => {
      await blocked
    })
    const tab = await createTab()

    await tab.select('de')
    await settle()
    mockGetCurrentAccount.mockReturnValue({ uuid: SECOND_ACCOUNT })
    releaseLock()
    await blocking
    await settle()

    expect(setLocale).not.toHaveBeenCalled()
  })

  it('retries a failed write until the server confirms it', async () => {
    const state: { locale?: string } = {}
    const setLocale = jest
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockImplementation(async (locale: string) => {
        state.locale = locale
      })
    mockClient(setLocale)
    const tab = await createTab()

    await tab.select('de')
    await settle()

    expect(setLocale).toHaveBeenCalledTimes(3)
    expect(state.locale).toBe('de')
  })

  it('stops after three failed attempts and lets a fresh selection retry', async () => {
    const setLocale = jest.fn().mockRejectedValue(new Error('unavailable'))
    mockClient(setLocale)
    const tab = await createTab()

    await tab.select('de')
    await settle()

    expect(setLocale.mock.calls).toEqual([['de'], ['de'], ['de']])

    setLocale.mockResolvedValue(undefined)
    await tab.select('de')
    await settle()

    expect(setLocale.mock.calls).toEqual([['de'], ['de'], ['de'], ['de']])
  })

  it('serializes rapid selections without navigator.locks', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const { setLocale, state } = useDelayedServer({ de: 20, en: 5 })
    const tab = await createTab()

    await tab.select('de')
    await tab.select('en')
    await jest.advanceTimersByTimeAsync(100)

    expect(mockRequestLock).not.toHaveBeenCalled()
    expect(setLocale.mock.calls.map(([locale]) => locale)).toEqual(['de', 'en'])
    expect(state.locale).toBe('en')
  })

  it('does not retry a write superseded while awaiting the server', async () => {
    let fail: (error: Error) => void = () => {}
    const setLocale = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<void>((_resolve, reject) => {
          fail = reject
        })
      )
      .mockResolvedValue(undefined)
    mockClient(setLocale)
    const first = await createTab()
    const second = await createTab()

    await first.select('de')
    await second.select('en')
    fail(new Error('unavailable'))
    await settle()

    expect(setLocale.mock.calls).toEqual([['de'], ['en']])
  })
})
