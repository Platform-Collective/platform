// SPDX-License-Identifier: EPL-2.0

import { NOTIFICATION_CONFIG_DOMAIN } from '@hcengineering/notification'
import { get } from 'svelte/store'
import { loadMailServiceState, mailServiceConfigured } from './mail-service'

jest.mock('svelte/store', () => ({
  writable: (value: unknown) => ({
    set: (next: unknown) => {
      value = next
    },
    current: () => value
  }),
  get: (store: { current: () => unknown }) => store.current()
}))

describe('mail service state', () => {
  it('uses the configuration reported by the server', async () => {
    const domainRequest = jest.fn().mockResolvedValue({ value: { mailConfigured: true } })
    await loadMailServiceState({ domainRequest })
    expect(domainRequest).toHaveBeenCalledWith(NOTIFICATION_CONFIG_DOMAIN, { getConfig: {} }, { retry: true })
    expect(get(mailServiceConfigured)).toBe(true)

    domainRequest.mockResolvedValue({ value: { mailConfigured: false } })
    await loadMailServiceState({ domainRequest })
    expect(get(mailServiceConfigured)).toBe(false)
  })

  it.each([null, undefined])('treats the answer %p of an older server as no mail service', async (value) => {
    mailServiceConfigured.set(true)
    await loadMailServiceState({ domainRequest: jest.fn().mockResolvedValue({ value }) })
    expect(get(mailServiceConfigured)).toBe(false)
  })

  it('falls back to no mail service and reports a failed request', async () => {
    mailServiceConfigured.set(true)
    const report = jest.spyOn(console, 'error').mockImplementation(() => {})
    await loadMailServiceState({ domainRequest: jest.fn().mockRejectedValue(new Error('Connection closed')) })
    expect(get(mailServiceConfigured)).toBe(false)
    expect(report).toHaveBeenCalled()
    report.mockRestore()
  })

  it('ignores a late answer for a previous client', async () => {
    let answer: (result: any) => void = () => {}
    const previous = loadMailServiceState({
      domainRequest: jest.fn().mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        })
      )
    })
    await loadMailServiceState({ domainRequest: jest.fn().mockResolvedValue({ value: { mailConfigured: false } }) })
    answer({ value: { mailConfigured: true } })
    await previous
    expect(get(mailServiceConfigured)).toBe(false)
  })
})
