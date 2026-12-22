// SPDX-License-Identifier: EPL-2.0

import { type Account, AccountRole, type Client, setCurrentAccount } from '@hcengineering/core'

import { getCommunicationClient, setCommunicationClient } from '../communication'

jest.mock('svelte', () => ({ onDestroy: () => {} }))
jest.mock('svelte/store', () => ({ get: () => 'en' }))
jest.mock('@hcengineering/communication-client-query', () => ({ initLiveQueries: () => {} }))
jest.mock('@hcengineering/hulylake-client', () => ({ getWorkspaceClient: () => ({}) }))
jest.mock('@hcengineering/ui', () => ({
  addNotification: () => {},
  NotificationSeverity: {}
}))
jest.mock('@hcengineering/view', () => ({
  __esModule: true,
  default: {
    string: { ReadOnlyWarningTitle: 'embedded:embedded:Title', ReadOnlyWarningMessage: 'embedded:embedded:Message' },
    component: {}
  }
}))
jest.mock('../file', () => ({ getCurrentWorkspaceUuid: () => 'workspace' }))
jest.mock('../utils', () => ({ addTxListener: () => {}, removeTxListener: () => {} }))
jest.mock('../plugin', () => ({ __esModule: true, default: { metadata: {} } }))

it.each([
  [AccountRole.User, true],
  [AccountRole.ReadOnlyGuest, false]
])('tells whether an attachment change of a %s was sent', async (role, sent) => {
  setCurrentAccount({ role, fullSocialIds: [], primarySocialId: 'social' } as unknown as Account)
  jest.spyOn(console, 'log').mockImplementation(() => {})
  const domainRequest = jest.fn(async () => ({ domain: 'communication', value: {} }))
  await setCommunicationClient({ domainRequest } as unknown as Client)

  const result = await getCommunicationClient().attachmentPatch('card' as any, 'message' as any, {
    remove: ['attachment' as any]
  })
  expect(result).toBe(sent)
  expect(domainRequest).toHaveBeenCalledTimes(sent ? 1 : 0)
})
