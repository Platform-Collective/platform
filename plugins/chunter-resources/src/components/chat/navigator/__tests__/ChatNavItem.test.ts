/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import ChatNavItem from '../ChatNavItem.svelte'
import type { ChatNavItemModel } from '../../types'

jest.mock('../NavItem.svelte', () => jest.requireActual('./mocks/NavItemMock.svelte'))
jest.mock('@hcengineering/ui', () => ({ IconEdit: 'edit' }))
jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({
    getHierarchy: () => ({ isDerived: (cls: string) => cls === 'chunter:class:Channel' }),
    getModel: () => ({ findAllSync: () => [] })
  })
}))
jest.mock('@hcengineering/notification-resources', () => ({
  InboxNotificationsClientImpl: {
    getClient: () => ({ inboxNotificationsByContext: { subscribe: () => () => {} } })
  },
  getNotificationsCount: async () => 0,
  isActivityNotification: () => false,
  isMentionNotification: () => false
}))
jest.mock('@hcengineering/view-resources', () => ({ getActions: jest.fn(), getObjectLinkId: jest.fn() }))
jest.mock('../channel-actions', () => ({ getChannelArchiveActions: jest.fn() }))
jest.mock('../../../../navigation', () => ({ openChannel: jest.fn() }))
jest.mock('../../../../chat-drafts', () => ({
  chatDraftTargetsStore: {
    subscribe: (run: (value: Set<string>) => void) => {
      run(new Set(['same']))
      return () => {}
    }
  },
  isChatDraftObject: (object: { _class: string }, hierarchy: { isDerived: (cls: string) => boolean }) =>
    hierarchy.isDerived(object._class)
}))

describe('chat navigator draft marker', () => {
  it.each([
    ['chunter:class:Channel', 'true'],
    ['tracker:class:Issue', 'false'],
    ['controlled:class:Document', 'false']
  ])('only shows a marker for a chat space (%s)', async (cls, expected) => {
    const target = document.createElement('div')
    const item = {
      id: 'same',
      object: { _id: 'same', _class: cls },
      title: '',
      icon: undefined,
      iconProps: {},
      withIconBackground: false
    } as unknown as ChatNavItemModel
    const component = new ChatNavItem({ target, props: { item, context: undefined } })
    await tick()
    expect(target.querySelector('[data-draft]')?.getAttribute('data-draft')).toBe(expected)
    component.$destroy()
  })
})
