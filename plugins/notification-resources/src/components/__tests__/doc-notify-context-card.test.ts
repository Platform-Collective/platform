/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
}

interface ComponentRuntimeModule {
  componentRuntime: () => ComponentRuntime
}

interface MountedComponent {
  $$: { ctx: unknown[] }
  $destroy: () => void
  $set: (props: Record<string, unknown>) => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: Error) => void
}

interface TestDoc {
  _id: string
  _class: string
}

interface TestNotification {
  _id: string
  _class: string
  createdBy: string
  isViewed: boolean
}

interface TitleLookup {
  identifier: Deferred<string>
  title: Deferred<string>
}

interface MountedCard {
  target: HTMLElement
  component: MountedComponent
  titles: TitleLookup[]
  persons: Array<Deferred<Map<string, string>>>
  handleError: jest.Mock
  emit: (doc?: TestDoc) => Promise<void>
  setNotifications: (notifications: TestNotification[]) => Promise<void>
}

const components = resolve(__dirname, '..')
const fixture = resolve(__dirname, 'Fixture.svelte')
const { componentRuntime } = jest.requireActual<ComponentRuntimeModule>(
  resolve(__dirname, '../../../../../packages/ui/src/__test__/svelte-component')
)

const documentClass = 'test:class:Document'
const doc: TestDoc = { _id: 'document-1', _class: documentClass }
const context = { _id: 'context-1', objectId: doc._id, objectClass: documentClass, objectSpace: 'space-1' }

function notificationItem (_id: string): TestNotification {
  return { _id, _class: 'test:class:Notification', createdBy: 'account-1', isViewed: false }
}

function deferred<T> (): Deferred<T> {
  let resolvePromise: (value: T) => void = () => {}
  let rejectPromise: (error: Error) => void = () => {}
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return { promise, resolve: resolvePromise, reject: rejectPromise }
}

/** Lets pending promise callbacks and the component update finish. */
async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

let mounted: MountedCard | undefined

/** Mounts the real card. Every title and person lookup stays pending until the test completes it. */
async function mountCard (): Promise<MountedCard> {
  const runtime = componentRuntime()
  const blank = runtime.evaluate('<span />', fixture).default
  const label = runtime.evaluate('<script>export let label</script><i>{label}</i>', fixture).default
  const row = runtime.evaluate('<script>export let value</script><b class="row">{value._id}</b>', fixture).default

  const titles: TitleLookup[] = []
  const persons: Array<Deferred<Map<string, string>>> = []
  const identifiers: Array<Deferred<string>> = []
  const handleError = jest.fn()
  let onResult: (result: TestDoc[]) => void = () => {}

  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError } })
  runtime.modules.set('@hcengineering/chunter', { default: { class: { ChatMessage: 'chunter:class:ChatMessage' } } })
  runtime.modules.set('@hcengineering/contact', {})
  runtime.modules.set('@hcengineering/contact-resources', {
    getPersonRefsByPersonIds: async (): Promise<Map<string, string>> => {
      const lookup = deferred<Map<string, string>>()
      persons.push(lookup)
      return await lookup.promise
    }
  })
  runtime.modules.set('@hcengineering/core', {
    AccountRole: { ReadOnlyGuest: 'READONLYGUEST' },
    getCurrentAccount: () => ({ role: 'USER' })
  })
  runtime.modules.set('@hcengineering/notification', {
    default: {
      class: { DocNotifyContext: 'notification:class:DocNotifyContext' },
      mixin: { NotificationContextPresenter: 'notification:mixin:NotificationContextPresenter' },
      string: { NoAccessToObject: 'No access' }
    }
  })
  runtime.modules.set('@hcengineering/presentation', {
    createQuery: () => ({
      query: (_class: string, _query: unknown, callback: (result: TestDoc[]) => void): void => {
        onResult = callback
      }
    }),
    getClient: () => ({
      getHierarchy: () => ({
        classHierarchyMixin: (): undefined => undefined,
        getClass: () => ({ label: 'Document' }),
        isDerived: (_class: string, base: string): boolean => _class === base
      })
    })
  })
  runtime.modules.set('@hcengineering/ui', {
    ButtonIcon: blank,
    CheckBox: blank,
    Component: blank,
    IconMoreV: blank,
    Label: label,
    Loading: blank,
    Spinner: blank,
    showPopup: jest.fn(),
    tooltip: () => ({})
  })
  runtime.modules.set('@hcengineering/view', { default: { string: { Archive: 'Archive', UnArchive: 'Unarchive' } } })
  runtime.modules.set('@hcengineering/view-resources', {
    Menu: blank,
    getDocIdentifier: async (): Promise<string> => {
      const lookup = deferred<string>()
      identifiers.push(lookup)
      return await lookup.promise
    },
    getDocTitle: async (): Promise<string> => {
      const lookup = deferred<string>()
      titles.push({ identifier: identifiers[titles.length], title: lookup })
      return await lookup.promise
    }
  })
  runtime.modules.set(resolve(components, 'NotifyContextIcon.svelte'), { default: blank })
  runtime.modules.set(resolve(components, 'inbox/InboxNotificationPresenter.svelte'), { default: row })
  runtime.modules.set(resolve(components, '../utils'), {
    isActivityNotification: (): boolean => false,
    isMentionNotification: (): boolean => false
  })

  const Card = runtime.load(resolve(components, 'DocNotifyContextCard.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const component = new Card({ target, props: { value: context, notifications: [notificationItem('initial')] } })
  await settle()

  mounted = {
    target,
    component,
    titles,
    persons,
    handleError,
    emit: async (result) => {
      onResult(result === undefined ? [] : [result])
      await settle()
    },
    setNotifications: async (notifications) => {
      component.$set({ notifications })
      await settle()
    }
  }
  return mounted
}

async function completeTitle (lookup: TitleLookup, name: string): Promise<void> {
  lookup.identifier.resolve(`${name}-ID`)
  lookup.title.resolve(`${name} title`)
  await settle()
}

function shownTitles (card: MountedCard): string[] {
  return Array.from(card.target.querySelectorAll('.labels > span'), (it) => it.textContent?.trim() ?? '')
}

function shownRows (card: MountedCard): string[] {
  return Array.from(card.target.querySelectorAll('.row'), (it) => it.textContent ?? '')
}

afterEach(() => {
  mounted?.component.$destroy()
  mounted = undefined
  document.body.replaceChildren()
})

describe('DocNotifyContextCard', () => {
  it.each([
    ['a newer document version', { ...doc }],
    ['the same document reference', doc]
  ])('keeps the newest title when an older lookup for %s finishes last', async (_name, next) => {
    const card = await mountCard()
    await card.emit(doc)
    await card.emit(next)
    expect(card.titles).toHaveLength(2)

    await completeTitle(card.titles[1], 'New')
    expect(shownTitles(card)).toEqual(['New-ID', 'New title'])

    await completeTitle(card.titles[0], 'Old')
    expect(shownTitles(card)).toEqual(['New-ID', 'New title'])
  })

  it('keeps the newest grouping when an older lookup finishes last', async () => {
    const card = await mountCard()
    await card.emit(doc)
    await card.setNotifications([notificationItem('newest')])
    expect(card.persons).toHaveLength(2)

    card.persons[1].resolve(new Map())
    await settle()
    expect(shownRows(card)).toEqual(['newest'])

    card.persons[0].resolve(new Map())
    await settle()
    expect(shownRows(card)).toEqual(['newest'])
  })

  it('drops a title that arrives after the document disappeared', async () => {
    const card = await mountCard()
    await card.emit(doc)
    await card.emit()
    await completeTitle(card.titles[0], 'Old')

    await card.emit(doc)
    expect(card.target.textContent).not.toContain('Old')

    await completeTitle(card.titles[1], 'New')
    expect(shownTitles(card)).toEqual(['New-ID', 'New title'])
  })

  it('clears a shown title when the document disappears', async () => {
    const card = await mountCard()
    await card.emit(doc)
    await completeTitle(card.titles[0], 'Old')
    expect(shownTitles(card)).toEqual(['Old-ID', 'Old title'])

    await card.emit()
    await card.emit(doc)
    expect(card.target.textContent).not.toContain('Old')
  })

  it('ignores results that arrive after the card was destroyed', async () => {
    const card = await mountCard()
    await card.emit(doc)
    card.component.$destroy()

    await completeTitle(card.titles[0], 'Old')
    card.persons[0].resolve(new Map())
    await settle()

    // Svelte empties the component context on destroy, so any later assignment would show up here.
    expect(Object.keys(card.component.$$.ctx)).toEqual([])
    expect(card.handleError).not.toHaveBeenCalled()
  })

  it('reports a failed title lookup only while it is the latest one', async () => {
    const card = await mountCard()
    await card.emit(doc)
    await card.emit({ ...doc })
    const error = new Error('latest title lookup failed')

    card.titles[1].title.reject(error)
    await settle()
    expect(card.handleError.mock.calls).toEqual([[error]])

    card.titles[0].title.reject(new Error('older title lookup failed'))
    await settle()
    expect(card.handleError).toHaveBeenCalledTimes(1)
  })

  it('reports a failed grouping only while it is the latest one', async () => {
    const card = await mountCard()
    await card.setNotifications([notificationItem('newest')])
    const error = new Error('latest grouping failed')

    card.persons[1].reject(error)
    await settle()
    expect(card.handleError.mock.calls).toEqual([[error]])

    card.persons[0].reject(new Error('older grouping failed'))
    await settle()
    expect(card.handleError).toHaveBeenCalledTimes(1)
  })
})
