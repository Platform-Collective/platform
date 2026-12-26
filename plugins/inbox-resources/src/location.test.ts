// SPDX-License-Identifier: EPL-2.0

import type { Location } from '@hcengineering/ui'

import { getMessageInfoFromLocation } from './location'

jest.mock('@hcengineering/ui', () => ({}))
jest.mock('@hcengineering/inbox', () => ({ inboxId: 'inbox' }))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('@hcengineering/activity', () => ({}))
jest.mock('@hcengineering/platform', () => ({}))
jest.mock('@hcengineering/chunter', () => ({}))
jest.mock('@hcengineering/activity-resources', () => ({}))
jest.mock('@hcengineering/presentation', () => ({}))
jest.mock('@hcengineering/notification-resources', () => ({}))

function inboxLocation (message?: string | null, app = 'inbox'): Location {
  return { path: ['workbench', 'workspace', app, 'card'], query: { message: message ?? null } }
}

describe('getMessageInfoFromLocation', () => {
  it('keeps the complete time of a message link', () => {
    const date = '2026-12-22T10:15:30.123Z'
    const info = getMessageInfoFromLocation(inboxLocation(encodeURIComponent(`message-1:${date}`)))

    expect(info?.id).toBe('message-1')
    expect(info?.date?.getTime()).toBe(Date.parse(date))
  })

  it('accepts a link that was already decoded', () => {
    const info = getMessageInfoFromLocation(inboxLocation('message-1:2026-12-22T10:15:30.123Z'))

    expect(info?.date?.toISOString()).toBe('2026-12-22T10:15:30.123Z')
  })

  it('respects a time zone offset', () => {
    const info = getMessageInfoFromLocation(inboxLocation('message-1:2026-12-22T12:15:30+02:00'))

    expect(info?.date?.toISOString()).toBe('2026-12-22T10:15:30.000Z')
  })

  it('supports links without a time', () => {
    expect(getMessageInfoFromLocation(inboxLocation('message-1'))).toEqual({ id: 'message-1', date: undefined })
  })

  it.each(['message-1:', 'message-1:not-a-date', 'message-1:2026-12-22T10'])('drops the invalid time of %s', (link) => {
    expect(getMessageInfoFromLocation(inboxLocation(link))).toEqual({ id: 'message-1', date: undefined })
  })

  it('ignores locations without a message', () => {
    expect(getMessageInfoFromLocation(inboxLocation())).toBeUndefined()
    expect(getMessageInfoFromLocation(inboxLocation(':2026-12-22T10:15:30.123Z'))).toBeUndefined()
    expect(getMessageInfoFromLocation(inboxLocation('message-1', 'tracker'))).toBeUndefined()
  })
})
