/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface InboxRoute {
  path: string[]
  query?: { context: string, message?: unknown }
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface InboxComponent {
  $destroy: () => void
}

interface Writable<T> {
  set: (value: T) => void
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../packages/ui/src/__test__/svelte-component'
)
const messageClass = 'activity:class:ActivityMessage'
const message = { _id: 'message-1' }
const newerMessage = { _id: 'message-2' }
const context = { _id: 'inbox-context', objectClass: 'issue-class', objectId: 'issue-1' }
const route = (query?: InboxRoute['query'], thread?: string): InboxRoute => ({
  path: ['workbench', 'workspace', 'notification', 'issue-1|issue-class', ...(thread === undefined ? [] : [thread])],
  query
})

let destroyInbox: (() => void) | undefined

interface InboxFixture {
  target: HTMLElement
  location: Writable<InboxRoute>
  findOne: jest.Mock
  openThread: jest.Mock
  resetContext: jest.Mock
  settle: () => Promise<void>
}

const mountInbox = (initialRoute: InboxRoute, cached = false, compact = false, width = 900): InboxFixture => {
  const { modules, evaluate, load, tick } = componentRuntime()
  const { writable } = evaluate("export { writable } from 'svelte/store'", resolve(__dirname, 'test-store.ts')) as {
    writable: <T>(value: T) => Writable<T>
  }
  const location = writable(initialRoute)
  const findOne = jest.fn()
  const openThread = jest.fn()
  const resetContext = jest.fn()
  const empty = evaluate('', `${__dirname}/empty.svelte`).default
  const panel = evaluate(
    `<script>
       import { createEventDispatcher } from 'svelte'
       export let is
       export let props
       const dispatch = createEventDispatcher()
     </script>
     <button data-panel={is} on:click={() => dispatch('close')}>{props.activityMessage?._id ?? ''}</button>`,
    `${__dirname}/test-panel.svelte`
  ).default

  modules.set('@hcengineering/activity', { default: { class: { ActivityMessage: messageClass } } })
  modules.set('@hcengineering/chunter', {
    default: { class: { ChunterSpace: 'chunter:class:ChunterSpace' }, function: { OpenThreadInSidebar: 'open-thread' } }
  })
  modules.set('@hcengineering/core', { getCurrentAccount: () => ({ uuid: 'account-1' }) })
  modules.set('@hcengineering/notification', { notificationId: 'notification' })
  modules.set('@hcengineering/platform', { getResource: async () => openThread })
  modules.set('@hcengineering/presentation', {
    ActionContext: empty,
    createQuery: () => ({}),
    getClient: () => ({
      findOne,
      getHierarchy: () => ({ isDerived: () => false, classHierarchyMixin: () => undefined }),
      getModel: () => ({ findAllSync: () => [] }),
      apply: () => ({ commit: async () => {} })
    })
  })
  modules.set('@hcengineering/ui', {
    default: { string: { Back: 'Back' } },
    Button: evaluate(
      '<script>export let label;</script><button on:click>{label}</button>',
      `${__dirname}/test-button.svelte`
    ).default,
    closePanel: jest.fn(),
    Component: panel,
    defineSeparators: jest.fn(),
    deviceOptionsStore: writable({ navigator: { visible: false } }),
    getCurrentLocation: () => initialRoute,
    Label: empty,
    location,
    resizeObserver: (element: HTMLElement, onResize: (element: HTMLElement) => void): { destroy: () => void } => {
      Object.defineProperty(element, 'clientWidth', { value: width })
      onResize(element)
      return { destroy: jest.fn() }
    },
    restoreLocation: jest.fn(),
    Scroller: empty,
    Separator: empty,
    TabList: empty
  })
  modules.set('@hcengineering/view', {
    default: { component: { EditDoc: 'edit-doc' }, mixin: {}, string: {} },
    decodeObjectURI: (uri: string) => uri.split('|')
  })
  modules.set('@hcengineering/view-resources', { parseLinkId: async (_providers: unknown, id: string) => id })
  modules.set(resolve(__dirname, '../../plugin'), { default: { string: {} } })
  modules.set(resolve(__dirname, '../../utils'), {
    getDisplayInboxData: () => new Map(),
    resetInboxContext: resetContext,
    resolveLocation: async (loc: InboxRoute) => ({ loc })
  })
  modules.set(resolve(__dirname, '../../inboxNotificationsClient'), {
    InboxNotificationsClientImpl: {
      getClient: () => ({
        activityInboxNotifications: writable(
          cached ? [{ attachedTo: message._id, $lookup: { attachedTo: message } }] : []
        ),
        inboxNotificationsByContext: writable(new Map()),
        contextById: writable(new Map([[context._id, context]])),
        contextByDoc: writable(new Map()),
        contexts: writable([]),
        readNotifications: async () => {}
      })
    }
  })
  for (const child of ['InboxGroupedListView', 'InboxMenuButton', 'SettingsButton']) {
    modules.set(`${__dirname}/${child}.svelte`, { default: empty })
  }

  const target = document.createElement('div')
  const { default: Inbox } = load(`${__dirname}/Inbox.svelte`) as {
    default: new (options: { target: HTMLElement, props: { compact: boolean } }) => InboxComponent
  }
  const inbox = new Inbox({ target, props: { compact } })
  destroyInbox = () => {
    inbox.$destroy()
  }
  const settle = async (): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
  }
  return { target, location, findOne, openThread, resetContext, settle }
}

afterEach(() => {
  destroyInbox?.()
})

test.each([
  ['missing', { context: context._id }],
  ['empty', { context: context._id, message: '' }],
  ['non-string', { context: context._id, message: 42 }]
])('skips the client lookup for a %s message query', async (_label, query) => {
  const { target, findOne, settle } = mountInbox(route(query))
  await settle()

  expect(target.querySelector('[data-panel="edit-doc"]')).not.toBeNull()
  expect(findOne).not.toHaveBeenCalled()
})

test('shows a cached message and still lets the user close the selection', async () => {
  const { target, findOne, resetContext, settle } = mountInbox(
    route({ context: context._id, message: message._id }),
    true
  )
  await settle()

  const panel = target.querySelector<HTMLButtonElement>('[data-panel="edit-doc"]')
  expect(panel?.textContent).toBe(message._id)
  expect(findOne).not.toHaveBeenCalled()

  panel?.click()
  await settle()

  expect(resetContext).toHaveBeenCalledTimes(1)
  expect(target.querySelector('[data-panel="edit-doc"]')).toBeNull()
})

test('opens the thread with the selected message ID and shows the fallback result', async () => {
  const { target, findOne, openThread, settle } = mountInbox(
    route({ context: context._id, message: message._id }, 'thread-1')
  )
  findOne.mockResolvedValue(message)
  await settle()

  expect(openThread).toHaveBeenCalledWith('thread-1', undefined, undefined, message._id, { autofocus: false }, false)
  expect(findOne).toHaveBeenCalledTimes(1)
  expect(findOne).toHaveBeenCalledWith(messageClass, { _id: message._id })
  expect(target.querySelector('[data-panel="edit-doc"]')?.textContent).toBe(message._id)
})

test('ignores a stale lookup after navigating to a newer message', async () => {
  const { target, location, findOne, settle } = mountInbox(route({ context: context._id, message: message._id }))
  let finishOldLookup: ((value: typeof message) => void) | undefined
  findOne
    .mockReturnValueOnce(
      new Promise<typeof message>((resolve) => {
        finishOldLookup = resolve
      })
    )
    .mockResolvedValueOnce(newerMessage)
  await settle()
  expect(findOne).toHaveBeenCalledWith(messageClass, { _id: message._id })

  location.set(route({ context: context._id, message: newerMessage._id }))
  await settle()
  expect(target.querySelector('[data-panel="edit-doc"]')?.textContent).toBe(newerMessage._id)

  finishOldLookup?.(message)
  await settle()
  expect(target.querySelector('[data-panel="edit-doc"]')?.textContent).toBe(newerMessage._id)
})

test.each([
  { compact: true, width: 390 },
  { compact: false, width: 720 }
])('returns from the detail to the list via Back at $width px', async ({ compact, width }) => {
  const { target, resetContext, settle } = mountInbox(route({ context: context._id }), false, compact, width)
  await settle()

  const back = Array.from(target.querySelectorAll('button')).find(({ textContent }) => textContent === 'Back')
  expect(back).toBeDefined()
  expect(target.querySelector('.inbox-list')?.classList.contains('compact-hidden')).toBe(true)

  back?.click()
  await settle()
  expect(resetContext).toHaveBeenCalledTimes(1)
  expect(target.querySelector('.inbox-list')?.classList.contains('compact-hidden')).toBe(false)
  expect(target.querySelector('[data-panel="edit-doc"]')).toBeNull()
})

test('keeps the wide inbox list beside a selected detail when the workbench navigator is collapsed', async () => {
  const { target, settle } = mountInbox(route({ context: context._id }))
  await settle()

  expect(target.querySelector('.inbox-list')?.classList.contains('compact-hidden')).toBe(false)
  expect(target.querySelector('[data-panel="edit-doc"]')).not.toBeNull()
})
