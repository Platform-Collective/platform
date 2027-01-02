/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import type { Ref } from '@hcengineering/core'
import type { ActivityInboxNotification, DocNotifyContext } from '@hcengineering/notification'
import type { InboxNotificationsClientImpl } from './inboxNotificationsClient'
import type * as InboxUtils from './utils'

interface Delivery {
  _id: string
  _class: string
  docNotifyContext: string
  space: string
  isViewed: boolean
  archived: boolean
  createdOn: number
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../packages/ui/src/__test__/svelte-component'
)
const activityClass = 'activity'
const updateClass = 'update'

const visible = { _id: 'visible', objectId: 'issue-1', objectClass: 'issue' } as unknown as DocNotifyContext
const hidden = { _id: 'hidden', objectId: 'issue-2', objectClass: 'other' } as unknown as DocNotifyContext

function fixture (
  viewed = false,
  archivedRow = false
): {
  utils: typeof InboxUtils
  client: InboxNotificationsClientImpl
  records: Delivery[]
  update: jest.Mock
  apply: jest.Mock
  confirmations: Array<Record<string, unknown>>
  mount: () => { target: HTMLElement, destroy: () => void, tick: () => Promise<void> }
} {
  const { modules, load, evaluate, tick } = componentRuntime()
  const records = [visible, hidden].map(({ _id }) => ({
    _id: `delivery-${_id}`,
    _class: activityClass,
    docNotifyContext: _id,
    space: 'space',
    isViewed: viewed,
    archived: false,
    createdOn: 1000
  }))
  if (archivedRow) records.push({ ...records[0], _id: 'archived-delivery', _class: 'common', archived: true })
  const update = jest.fn()
  const confirmations: Array<Record<string, unknown>> = []
  const hierarchy = { isDerived: () => false, getClass: () => ({}) }
  const apply = jest.fn(() => ({
    findAll: jest.fn(
      async (
        _class: string,
        filter: { isViewed?: boolean, archived: boolean, docNotifyContext?: { $in: string[] } }
      ): Promise<Delivery[]> =>
        records.filter(
          (record) =>
            record.archived === filter.archived &&
            (filter.isViewed === undefined || record.isViewed === filter.isViewed) &&
            (filter.docNotifyContext?.$in.includes(record.docNotifyContext) ?? true)
        )
    ),
    update,
    updateDoc: async (_class: string, _space: string, id: string, patch: Partial<Delivery>) => {
      Object.assign(records.find((record) => record._id === id) ?? {}, patch)
    },
    commit: async () => {}
  }))

  modules.set('@hcengineering/activity', {
    default: { class: { ActivityMessage: 'message', DocUpdateMessage: updateClass } }
  })
  modules.set('@hcengineering/analytics', { Analytics: { handleEvent: jest.fn() } })
  modules.set('@hcengineering/chunter', {
    default: { class: { ThreadMessage: 'thread' }, function: { OpenThreadInSidebar: 'open-thread' } }
  })
  modules.set('@hcengineering/contact', { default: { class: { Channel: 'channel' } } })
  modules.set('@hcengineering/core', {
    default: { space: { Workspace: 'workspace' }, class: {} },
    toIdMap: (items: DocNotifyContext[]) => new Map(items.map((item) => [item._id, item])),
    SortingOrder: { Ascending: 1, Descending: -1 },
    getCurrentAccount: () => ({ uuid: 'account-1' }),
    groupByArray: <T> (items: T[], keyOf: (item: T) => string): Map<string, T[]> => {
      const groups = new Map<string, T[]>()
      for (const item of items) {
        const key = keyOf(item)
        groups.set(key, [...(groups.get(key) ?? []), item])
      }
      return groups
    }
  })
  modules.set('@hcengineering/notification', {
    default: {
      class: {
        InboxNotification: 'notification',
        ActivityInboxNotification: activityClass,
        CommonInboxNotification: 'common'
      },
      string: {
        ArchiveAllConfirmationTitle: 'all-title',
        ArchiveAllConfirmationMessage: 'all-message',
        ArchiveFilteredConfirmationTitle: 'filtered-title',
        ArchiveFilteredConfirmationMessage: 'filtered-message'
      }
    },
    notificationId: 'notification'
  })
  modules.set('@hcengineering/platform', {})
  const widget = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, name + '.svelte')).default
  const empty = widget('empty', '')
  const buttonMenu = widget(
    'menu',
    `<script>
      import { createEventDispatcher } from 'svelte'
      export let items = []
      const dispatch = createEventDispatcher()
    </script>
    {#each items as item (item.id)}
      <button data-action={item.id} on:click={() => dispatch('selected', item.id)}>{item.id}</button>
    {/each}`
  )
  const settings = widget(
    'settings',
    '<script>export let items</script>{#each items as item (item.id)}<button data-setting={item.id} on:click={item.onToggle}>{item.id}</button>{/each}'
  )
  const tabs = widget(
    'tabs',
    `<script>
      import { createEventDispatcher } from 'svelte'
      const dispatch = createEventDispatcher()
    </script>
    <button data-type on:click={() => dispatch('select', { id: 'issue' })}>Issues</button>`
  )
  const route = { path: ['workbench', 'workspace', 'notification'] }
  const { writable } = evaluate("export { writable } from 'svelte/store'", resolve(__dirname, 'test-store.ts')) as {
    writable: (value: unknown) => unknown
  }
  modules.set('@hcengineering/presentation', {
    ActionContext: empty,
    createQuery: () => ({
      query: (kind: string, filter: { archived?: boolean }, callback: (rows: Delivery[]) => void) => {
        if (filter.archived === true) callback(records.filter((row) => row.archived && row._class === kind))
      }
    }),
    getClient: () => ({ apply, getHierarchy: () => hierarchy, getModel: () => ({ findAllSync: () => [] }) }),
    onClient: jest.fn()
  })
  modules.set('@hcengineering/ui', {
    ButtonMenu: buttonMenu,
    Scroller: widget('scroller', '<script>export let divScroll</script><div bind:this={divScroll}><slot /></div>'),
    Label: empty,
    Separator: empty,
    TabList: tabs,
    closePanel: jest.fn(),
    defineSeparators: jest.fn(),
    location: writable(route),
    deviceOptionsStore: writable({ navigator: { visible: true } }),
    getLocation: () => ({ path: [...route.path] }),
    getCurrentLocation: () => route,
    navigate: jest.fn(),
    resizeObserver: (element: HTMLElement, onResize: (element: HTMLElement) => void): { destroy: () => void } => {
      Object.defineProperty(element, 'clientWidth', { value: 900 })
      onResize(element)
      return { destroy: jest.fn() }
    },
    restoreLocation: jest.fn(),
    showPopup: async (_component: unknown, { action, ...text }: { action: () => Promise<void> }) => {
      confirmations.push(text)
      await action()
    }
  })
  modules.set('@hcengineering/view', { default: { icon: {}, mixin: {}, string: {} }, decodeObjectURI: () => [] })
  modules.set('@hcengineering/view-resources', {})
  modules.set(resolve(__dirname, 'plugin'), {
    default: { string: {}, class: { ActivityInboxNotification: activityClass, CommonInboxNotification: 'common' } }
  })
  const groupedList = widget('grouped-list', '<script>export let data</script><div data-visible-count={data.size} />')
  modules.set(resolve(__dirname, 'components/inbox/InboxGroupedListView.svelte'), { default: groupedList })
  modules.set(resolve(__dirname, 'components/inbox/SettingsButton.svelte'), { default: settings })
  const activityUtils = load(resolve(__dirname, '../../activity-resources/src/activityMessagesUtils.ts'))
  modules.set('@hcengineering/activity-resources', {
    ...activityUtils,
    isActivityMessageClass: () => true,
    messageInFocus: writable(undefined)
  })
  const utils = load(resolve(__dirname, 'utils.ts')) as unknown as typeof InboxUtils
  const { InboxNotificationsClientImpl: Client } = load(resolve(__dirname, 'inboxNotificationsClient.ts')) as {
    InboxNotificationsClientImpl: typeof InboxNotificationsClientImpl
  }
  const client = Client.getClient()
  client.contexts.set([visible, hidden])
  function mount (): { target: HTMLElement, destroy: () => void, tick: () => Promise<void> } {
    client.activityInboxNotifications.set(
      records
        .filter(({ archived }) => !archived)
        .map((record) => ({
          ...record,
          attachedTo: record._id,
          $lookup: { attachedTo: { _id: record._id, _class: 'message', createdOn: record.createdOn } }
        })) as unknown as ActivityInboxNotification[]
    )
    const target = document.createElement('div')
    const { default: Inbox } = load(resolve(__dirname, 'components/inbox/Inbox.svelte')) as {
      default: new (options: { target: HTMLElement }) => { $destroy: () => void }
    }
    const inbox = new Inbox({ target })
    return {
      target,
      destroy: () => {
        inbox.$destroy()
      },
      tick: async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        await tick()
      }
    }
  }
  return { utils, client, records, update, apply, confirmations, mount }
}

afterEach(() => {
  localStorage.clear()
})

const actions = [
  ['read', 'readAllNotifications', false, { isViewed: true, archived: false }],
  ['archive', 'archiveAllNotifications', false, { isViewed: true, archived: true }],
  ['unread', 'unreadAllNotifications', true, { isViewed: false, archived: false }]
] as const

test.each(actions)(
  '%s only writes deliveries and timestamps in the selected contexts',
  async (_label, action, viewed, next) => {
    const { client, records, update } = fixture(viewed)
    const execute: (scope?: ReadonlyArray<Ref<DocNotifyContext>>) => Promise<void> = client[action].bind(client)
    await execute([visible._id])

    expect(records[0]).toMatchObject(next)
    expect(records[1]).toMatchObject({ isViewed: viewed, archived: false })
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(visible, { lastViewedTimestamp: expect.any(Number) })
    if (action === 'unreadAllNotifications') {
      expect(update).toHaveBeenCalledWith(visible, { lastViewedTimestamp: 999 })
    }
  }
)

test.each(actions)('%s leaves everything unchanged when the filtered list is empty', async (_label, action, viewed) => {
  const { client, records, update } = fixture(viewed)
  const execute: (scope?: ReadonlyArray<Ref<DocNotifyContext>>) => Promise<void> = client[action].bind(client)
  await execute([])

  expect(records).toEqual(records.map((record) => ({ ...record, isViewed: viewed, archived: false })))
  expect(update).not.toHaveBeenCalled()
})

test('the real display helper keeps mixed read groups unread', () => {
  const { utils, records } = fixture()
  const deliveries = records.map((record, index) => ({
    ...record,
    docNotifyContext: visible._id,
    isViewed: index === 1,
    attachedTo: `message-${index}`,
    $lookup: {
      attachedTo: {
        _id: `message-${index}`,
        _class: updateClass,
        attachedTo: 'issue-1',
        attachedToClass: 'issue',
        objectId: `child-${index}`,
        action: 'create',
        createdOn: 1000 + index
      }
    }
  })) as unknown as ActivityInboxNotification[]

  expect(utils.getDisplayInboxNotifications(deliveries)).toEqual([
    expect.objectContaining({
      _id: 'delivery-hidden',
      combinedIds: ['delivery-visible', 'delivery-hidden'],
      isViewed: false
    })
  ])
})

test.each(actions.flatMap((action) => [false, true].map((archivedRow) => [...action, archivedRow] as const)))(
  '%s leaves active deliveries and context timestamps alone in Archived (%#)',
  async (action, _method, viewed, _next, archivedRow) => {
    const { mount, records, update, apply } = fixture(viewed, archivedRow)
    const snapshot = records.map((record) => ({ ...record }))
    const { target, destroy, tick } = mount()
    try {
      target.querySelector<HTMLButtonElement>('[data-setting="archive"]')?.click()
      await tick()
      expect(target.querySelector('[data-visible-count]')?.getAttribute('data-visible-count')).toBe(
        archivedRow ? '1' : '0'
      )
      target.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
      await tick()

      expect(records).toEqual(snapshot)
      expect(update).not.toHaveBeenCalled()
      expect(apply).not.toHaveBeenCalled()
    } finally {
      destroy()
    }
  }
)

test.each(actions)('%s uses the visible type in the Inbox menu', async (action, _method, viewed, next) => {
  const { mount, records, update } = fixture(viewed)
  const { target, destroy, tick } = mount()
  try {
    target.querySelector<HTMLButtonElement>('[data-type]')?.click()
    await tick()
    target.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
    await tick()

    expect(records[0]).toMatchObject(next)
    expect(records[1]).toMatchObject({ isViewed: viewed, archived: false })
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(visible, { lastViewedTimestamp: expect.any(Number) })
  } finally {
    destroy()
  }
})

test.each(actions)(
  '%s keeps its global scope in the unfiltered active Inbox',
  async (action, _method, viewed, next) => {
    const { mount, records, update } = fixture(viewed)
    const { target, destroy, tick } = mount()
    try {
      target.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
      await tick()

      expect(records[0]).toMatchObject(next)
      expect(records[1]).toMatchObject(next)
      expect(update).toHaveBeenCalledTimes(2)
    } finally {
      destroy()
    }
  }
)

test('archiving from Unread leaves a read conversation in the active Inbox', async () => {
  const { mount, records, update } = fixture()
  records[1].isViewed = true
  const { target, destroy, tick } = mount()
  try {
    target.querySelector<HTMLButtonElement>('[data-setting="unread"]')?.click()
    await tick()
    expect(target.querySelector('[data-visible-count]')?.getAttribute('data-visible-count')).toBe('1')
    target.querySelector<HTMLButtonElement>('[data-action="archive"]')?.click()
    await tick()

    expect(records[0]).toMatchObject({ isViewed: true, archived: true })
    expect(records[1]).toMatchObject({ isViewed: true, archived: false })
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(visible, { lastViewedTimestamp: expect.any(Number) })
  } finally {
    destroy()
  }
})

test.each([
  ['the type filter', '[data-type]', 1],
  ['the unread filter', '[data-setting="unread"]', 2]
])('the archive confirmation names the conversations shown by %s', async (_label, selector, count) => {
  const { mount, confirmations } = fixture()
  const { target, destroy, tick } = mount()
  try {
    target.querySelector<HTMLButtonElement>(selector)?.click()
    await tick()
    target.querySelector<HTMLButtonElement>('[data-action="archive"]')?.click()
    await tick()

    expect(confirmations).toEqual([{ label: 'filtered-title', labelProps: { count }, message: 'filtered-message' }])
  } finally {
    destroy()
  }
})

test('the archive confirmation keeps its text in the unfiltered Inbox', async () => {
  const { mount, confirmations } = fixture()
  const { target, destroy, tick } = mount()
  try {
    target.querySelector<HTMLButtonElement>('[data-action="archive"]')?.click()
    await tick()

    expect(confirmations).toEqual([{ label: 'all-title', message: 'all-message' }])
  } finally {
    destroy()
  }
})

test('archiving from Unread takes the read notifications of a mixed conversation', async () => {
  const { mount, records, confirmations } = fixture()
  records.push({ ...records[0], _id: 'read-delivery', isViewed: true })
  records[1].isViewed = true
  const { target, destroy, tick } = mount()
  try {
    target.querySelector<HTMLButtonElement>('[data-setting="unread"]')?.click()
    await tick()
    target.querySelector<HTMLButtonElement>('[data-action="archive"]')?.click()
    await tick()

    expect(confirmations).toEqual([expect.objectContaining({ labelProps: { count: 1 } })])
    expect(records.map(({ archived }) => archived)).toEqual([true, false, true])
  } finally {
    destroy()
  }
})
