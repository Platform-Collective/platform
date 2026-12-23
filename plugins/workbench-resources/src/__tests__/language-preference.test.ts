// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import { getMetadata } from '@hcengineering/platform'
import { writable } from 'svelte/store'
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

describe('language preference synchronization', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getMetadata).mockImplementation((key: string) => {
      if (key.includes('AccountsUrl')) return 'https://accounts.example.test'
      if (key.includes('Token')) return 'user-token'
    })
  })

  it('saves each selected language once and stops after unsubscribing', async () => {
    const setLocale = jest.fn().mockResolvedValue(undefined)
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    const language = writable('')

    const unsubscribe = syncLanguagePreference(language)
    language.set('de')
    language.set('en')
    language.set('en')
    unsubscribe()
    language.set('fr')
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(setLocale.mock.calls).toEqual([['de'], ['en']])
    expect(getClient).toHaveBeenCalledWith('https://accounts.example.test', 'user-token')
  })

  it('writes rapid language changes in selection order', async () => {
    let finishFirstWrite: () => void = () => {}
    const firstWrite = new Promise<void>((resolve) => {
      finishFirstWrite = resolve
    })
    const setLocale = jest.fn().mockReturnValueOnce(firstWrite).mockResolvedValueOnce(undefined)
    jest.mocked(getClient).mockReturnValue({ setLocale } as unknown as ReturnType<typeof getClient>)
    const language = writable('')

    const unsubscribe = syncLanguagePreference(language)
    language.set('de')
    language.set('en')

    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(setLocale.mock.calls).toEqual([['de']])
    finishFirstWrite()
    await firstWrite
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(setLocale.mock.calls).toEqual([['de'], ['en']])
    unsubscribe()
  })
})
