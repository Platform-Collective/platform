/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve as resolvePath } from 'node:path'

interface MountedPreview {
  $destroy: () => void
  $on: (event: string, handler: () => void) => void
  $set: (props: Record<string, unknown>) => void
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../packages/ui/src/__test__/svelte-component'
)
const plugins = resolvePath(__dirname, '../../../..')
const activity = resolvePath(plugins, 'activity-resources/src')
const communication = resolvePath(plugins, 'communication-resources/src')
const inbox = resolvePath(plugins, 'inbox-resources/src')
const timestamp = 1_700_000_000_000

interface PersonFixture {
  name: string
}

function row (sender: string, stored?: string): Record<string, unknown> {
  const message = { _id: sender, _class: 'message', createdBy: sender, createdOn: timestamp }
  return { ...message, attachedTo: message._id, combinedMessages: [message], intlParams: { senderName: stored } }
}

function mountPreview (
  grouped: boolean,
  width: number,
  stored?: string,
  cachedPeople: Record<string, PersonFixture> = {}
): {
  target: HTMLElement
  component: MountedPreview
  settle: () => Promise<void>
  respond: (sender: string, answer: PersonFixture | null | Error) => void
} {
  const { modules, evaluate, load, tick } = componentRuntime()
  type LookupResponse = PersonFixture | null | Error
  const pending = new Map<string, Array<(answer: LookupResponse) => void>>()
  const lookup = async (sender: string): Promise<PersonFixture | null> =>
    await new Promise((resolve, reject) => {
      const callbacks = pending.get(sender) ?? []
      callbacks.push((answer) => {
        if (answer instanceof Error) reject(answer)
        else resolve(answer)
      })
      pending.set(sender, callbacks)
    })
  const { writable } = evaluate("export { writable } from 'svelte/store'", resolvePath(__dirname, 'store.ts')) as {
    writable: (value: unknown) => unknown
  }
  const stub = (name: string, source = ''): unknown =>
    evaluate(source, resolvePath(__dirname, `test-${name}.svelte`)).default
  const label = stub('label', '<script>export let label</script>{label}')
  const empty = stub('empty')
  const dynamic = stub(
    'component',
    '<script>export let is, props, showLoading = true</script><svelte:component this={is} {...props} on:click />'
  )

  modules.set('@hcengineering/activity', { default: { mixin: {}, extension: {} } })
  modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  modules.set('@hcengineering/contact', { formatName: (name: string) => name })
  modules.set('@hcengineering/contact-resources', {
    Avatar: empty,
    SystemAvatar: empty,
    PersonPreviewProvider: stub('provider', '<script>export let value, inline</script><slot />'),
    employeeByPersonIdStore: writable(new Map(Object.entries(cachedPeople))),
    getPersonByPersonId: lookup,
    getPersonByPersonIdCb: (id: string, callback: (person: PersonFixture | null) => void) => {
      void lookup(id).then(callback, () => {
        callback(null)
      })
    }
  })
  modules.set('@hcengineering/core', { default: { account: { System: 'system' }, string: { System: 'System' } } })
  modules.set('@hcengineering/notification', {
    default: { class: {}, string: { UnknownSender: 'Unknown sender' } }
  })
  modules.set('@hcengineering/platform', { getEmbeddedLabel: (value: string) => value })
  modules.set('@hcengineering/presentation', {
    ComponentExtensions: stub('person', '<script>export let props, extension</script>{props.person.name}'),
    getClient: () => ({ getHierarchy: () => ({ classHierarchyMixin: () => ({ presenter: messagePreview }) }) })
  })
  modules.set('@hcengineering/text', {})
  modules.set('@hcengineering/ui', {
    Component: dynamic,
    Label: label,
    TimeSince: stub('time', '<script>export let value</script><time>{value}</time>'),
    resizeObserver: (element: HTMLElement, callback: (element: HTMLElement) => void) => {
      Object.defineProperty(element, 'clientWidth', { value: width })
      callback(element)
    },
    tooltip: () => {}
  })
  modules.set('@hcengineering/view-resources', { getActions: async () => [] })
  modules.set(resolvePath(activity, 'plugin'), { default: { mixin: {} } })
  modules.set(resolvePath(activity, 'components/reactions/ReactionsPreview.svelte'), { default: empty })
  modules.set(resolvePath(inbox, 'settings'), {
    isViewSettingEnabled: () => false,
    viewSettingsStore: writable([])
  })
  modules.set('@hcengineering/notification-resources', {
    get inboxSenderFallback () {
      return load(resolvePath(__dirname, '../../inbox-sender.ts')).inboxSenderFallback
    }
  })
  modules.set('@hcengineering/communication-resources', {
    PreviewTemplate: load(resolvePath(communication, 'components/preview/PreviewTemplate.svelte')).default
  })

  const messagePreview = evaluate(
    `<script>
       import BaseMessagePreview from '${resolvePath(activity, 'components/activity-message/BaseMessagePreview.svelte')}'
       export let value, type, readonly, actions, space, doc
     </script>
     <BaseMessagePreview message={value} {type} {readonly} {actions} on:click>Message preview</BaseMessagePreview>`,
    resolvePath(__dirname, 'test-message-preview.svelte')
  ).default
  modules.set('@hcengineering/activity-resources', {
    ...load(resolvePath(activity, 'types.ts')),
    ActivityMessagePreview: load(resolvePath(activity, 'components/activity-message/ActivityMessagePreview.svelte'))
      .default,
    combineActivityMessages: (messages: unknown[]) => messages,
    sortActivityMessages: (messages: unknown[]) => messages
  })
  const filename = grouped
    ? resolvePath(inbox, 'components/legacy/ActivityInboxNotificationPresenter.svelte')
    : resolvePath(__dirname, 'ActivityInboxNotificationPresenter.svelte')
  const Presenter = load(filename).default as new (options: {
    target: HTMLElement
    props: Record<string, unknown>
  }) => MountedPreview
  const target = document.createElement('div')
  const component = new Presenter({ target, props: { object: {}, value: row('alice', stored) } })
  return {
    component,
    target,
    settle: async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0)
      })
      await tick()
    },
    respond: (sender, answer) => {
      const finish = pending.get(sender)
      if (finish === undefined) throw new Error(`No lookup for ${sender}`)
      pending.delete(sender)
      for (const complete of finish) complete(answer)
    }
  }
}

describe.each([
  { layout: 'standard', grouped: false },
  { layout: 'grouped', grouped: true }
])('$layout Inbox sender', ({ grouped }) => {
  it.each([
    { stored: 'Saved sender', outcome: null },
    { stored: 'Saved sender', outcome: new Error('Lookup failed') },
    { stored: undefined, outcome: null },
    { stored: undefined, outcome: new Error('Lookup failed') }
  ])('shows a label while loading and after an incomplete lookup ($stored, $outcome)', async ({ stored, outcome }) => {
    const { target, component, settle, respond } = mountPreview(grouped, 900, stored)
    try {
      await settle()
      const label = stored ?? 'Unknown sender'
      expect(target.textContent).toContain(label)
      respond('alice', outcome)
      await settle()
      expect(target.textContent).toContain(label)
      expect(target.querySelector('time')?.textContent).toBe(String(timestamp))
    } finally {
      component.$destroy()
    }
  })

  it.each([
    { stored: 'Saved sender', outcome: null },
    { stored: undefined, outcome: new Error('Lookup failed') },
    { stored: 'Saved sender', outcome: { name: 'Current sender' } }
  ])('keeps the name out of a narrow column ($stored, $outcome)', async ({ stored, outcome }) => {
    const { target, component, settle, respond } = mountPreview(grouped, 284, stored)
    try {
      await settle()
      expect(target.textContent).not.toMatch(/sender/i)
      respond('alice', outcome)
      await settle()
      expect(target.textContent).not.toMatch(/sender/i)
      expect(target.textContent).toContain('Message preview')
      expect(target.querySelector('time')?.textContent).toBe(String(timestamp))
    } finally {
      component.$destroy()
    }
  })

  it.each(['Saved sender', undefined])('refreshes the label when the person resolves (%s)', async (stored) => {
    const { target, component, settle, respond } = mountPreview(grouped, 900, stored)
    try {
      await settle()
      const fallback = stored ?? 'Unknown sender'
      expect(target.textContent).toContain(fallback)
      respond('alice', { name: 'Current sender' })
      await settle()
      expect(target.textContent).toContain('Current sender')
      expect(target.textContent).not.toContain(fallback)
      expect(target.querySelector('time')?.textContent).toBe(String(timestamp))
      const click = jest.fn()
      if (grouped) target.addEventListener('click', click)
      else component.$on('click', click)
      const row = target.querySelector(grouped ? '.message-preview-template' : '.root')
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(click).toHaveBeenCalledTimes(1)
    } finally {
      component.$destroy()
    }
  })

  it('keeps the active row label when an earlier lookup resolves late', async () => {
    const { target, component, settle, respond } = mountPreview(grouped, 900, 'Saved Alice')
    try {
      await settle()
      expect(target.textContent).toContain('Saved Alice')
      component.$set({ value: row('bob', 'Saved Bob') })
      await settle()
      expect(target.textContent).toContain('Saved Bob')
      respond('bob', { name: 'Current Bob' })
      await settle()
      respond('alice', { name: 'Current Alice' })
      await settle()
      expect(target.textContent).toContain('Current Bob')
      expect(target.textContent).not.toContain('Current Alice')
    } finally {
      component.$destroy()
    }
  })
})

describe('grouped Inbox cached senders', () => {
  const cachedPeople = { alice: { name: 'Current Alice' }, bob: { name: 'Current Bob' } }

  it('shows a cached sender on the first render', async () => {
    const { target, component, settle } = mountPreview(true, 900, 'Saved Alice', cachedPeople)
    try {
      await settle()
      expect(target.textContent).toContain('Current Alice')
    } finally {
      component.$destroy()
    }
  })

  it('switches directly between cached sender names', async () => {
    const { target, component, settle } = mountPreview(true, 900, 'Saved Alice', cachedPeople)
    try {
      await settle()
      component.$set({ value: row('bob', 'Saved Bob') })
      await settle()
      expect(target.textContent).toContain('Current Bob')
      expect(target.textContent).not.toContain('Current Alice')
    } finally {
      component.$destroy()
    }
  })

  it.each(['Saved Carol', undefined])(
    'discards the previous name while an uncached sender loads (%s)',
    async (saved) => {
      const { target, component, settle } = mountPreview(true, 900, 'Saved Alice', cachedPeople)
      try {
        await settle()
        component.$set({ value: row('carol', saved) })
        await settle()
        expect(target.textContent).toContain(saved ?? 'Unknown sender')
        expect(target.textContent).not.toContain('Current Alice')
      } finally {
        component.$destroy()
      }
    }
  )

  it('ignores a late result after switching to a cached sender', async () => {
    const { target, component, settle, respond } = mountPreview(true, 900, 'Saved Alice', { bob: cachedPeople.bob })
    try {
      await settle()
      component.$set({ value: row('bob', 'Saved Bob') })
      await settle()
      respond('alice', { name: 'Late Alice' })
      await settle()
      expect(target.textContent).toContain('Current Bob')
      expect(target.textContent).not.toContain('Late Alice')
    } finally {
      component.$destroy()
    }
  })
})
