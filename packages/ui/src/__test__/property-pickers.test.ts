// SPDX-License-Identifier: EPL-2.0
import { dirname, resolve } from 'node:path'
import type { ComponentType } from 'svelte'
import type { Writable } from 'svelte/store'

import type * as PopupModule from '../popups'
import type * as TooltipModule from '../tooltips'
import { componentRuntime } from './svelte-component'
import type { ComponentConstructor, MountedComponent } from './svelte-component'

const ui = resolve(__dirname, '..')
const contacts = resolve(ui, '../../../plugins/contact-resources/src/components')
const tracker = resolve(ui, '../../../plugins/tracker-resources/src/components')
const view = resolve(ui, '../../../plugins/view-resources/src')
const presentation = resolve(ui, '../../presentation/src')
const people = [{ _id: 'one', _class: 'Person', name: 'First person', active: true }]
const issue = { _id: 'issue-a', _class: 'Issue', space: 'project', assignee: null }

interface OptionOptions {
  total?: boolean
}

interface EditRules {
  fieldQuery: Record<string, unknown>
  disableEdit: boolean
  disableUnset: boolean
}

type OptionResult = typeof people & { total: number }

interface PickerFixture {
  findAll: jest.Mock
  liveResult: jest.Mock
  commit: jest.Mock
  openAction: (object: unknown) => void
  mountPalette: (docs: Array<typeof issue>) => MountedComponent
  removePopup: () => void
  update: jest.Mock
  navigate: jest.Mock
  rules: EditRules
  mountEditor: (props: Record<string, unknown>) => MountedComponent
  publishLiveResult: (rows: OptionResult) => void
  mountPicker: (props?: Record<string, unknown>) => MountedComponent
  mountTrigger: () => MountedComponent
  flush: () => Promise<void>
  resize: (width: number) => void
  tooltipText: () => { label?: string, props?: Record<string, unknown> }
  destroy: () => void
}

function fixture (width: number, useCountContract = false): PickerFixture {
  const runtime = componentRuntime()
  const { modules, load, evaluate, tick } = runtime
  const storePath = resolve(dirname(require.resolve('svelte/package.json')), 'src/runtime/store/index.js')
  const { writable } = load(storePath) as { writable: <T>(value: T) => Writable<T> }
  const device = (docWidth: number): { docWidth: number, size: string, isMobile: boolean } => ({
    docWidth,
    size: docWidth < 768 ? 'sm' : 'xl',
    isMobile: false
  })
  const deviceOptionsStore = writable(device(width))
  const component = (name: string, markup: string): unknown => evaluate(markup, resolve(ui, name + '.svelte')).default
  const empty = component('empty', '')
  const label = component('label', '<script>export let label;</script>{label}')
  const button = component(
    'button',
    '<script>export let label;</script><button on:click>{label ?? ""}<slot name="content"/><slot/></button>'
  )
  const input = component(
    'input',
    '<script>export let value="";let field;export function focus(){field.focus()}</script><input bind:this={field} bind:value on:change/>'
  )
  const strings = new Proxy({}, { get: (_, key) => String(key) })
  const plugin = {
    default: {
      mixin: { Employee: 'Employee', ObjectPanel: 'ObjectPanel' },
      string: strings,
      icon: {},
      metadata: {},
      class: { Project: 'Project', Component: 'Component' },
      component: { EditDoc: 'EditDoc' }
    }
  }
  function result (query: { name?: { $like: string } }, options?: OptionOptions): OptionResult {
    const rows = people.filter((person) => person.name.includes(query.name?.$like ?? ''))
    return Object.assign(rows, { total: !useCountContract || options?.total === true ? rows.length : -1 })
  }
  const findAll = jest.fn(async (_class: unknown, query: { name?: { $like: string } }, options?: OptionOptions) =>
    result(query, options)
  )
  const liveResult = jest.fn(result)
  const update = jest.fn()
  const commit = jest.fn(async () => ({ result: true }))
  const navigate = jest.fn()
  const rules: EditRules = { fieldQuery: {}, disableEdit: false, disableUnset: false }
  let publishLiveResult: ((rows: OptionResult) => void) | undefined
  const hierarchy = { as: (person: unknown) => person, hasClass: () => false, classHierarchyMixin: () => undefined }
  const client = {
    getHierarchy: () => hierarchy,
    client: { findAll },
    findAll: async () => [],
    apply: () => ({ update, commit })
  }
  const mounted = new Set<MountedComponent>()
  const mount = (Component: ComponentConstructor, props: Record<string, unknown> = {}): MountedComponent => {
    const instance = new Component({ target: document.body, props })
    mounted.add(instance)
    return instance
  }

  modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn(), handleEvent: jest.fn() } })
  modules.set('@hcengineering/contact', {
    ...plugin,
    getCurrentEmployee: () => 'one',
    getName: (_h: unknown, person: (typeof people)[number]) => person.name,
    extractLeadingStatusEmoji: () => undefined,
    getWorkspaceMemberStatusSubtitle: () => undefined,
    isWorkspaceMemberStatusVisible: () => false,
    getFieldSearch: (_h: unknown, _class: unknown, _field: unknown, search: string) => ({
      like: search,
      matches: (name: string) => name.includes(search)
    })
  })
  modules.set('@hcengineering/core', {
    Hierarchy: { mixinOrClass: () => 'Person' },
    concatLink: (url: string, pathname: string) => url + pathname,
    notEmpty: (value: unknown) => value != null,
    getObjectValue: (key: 'name', person: (typeof people)[number]) => person[key]
  })
  modules.set('@hcengineering/platform', {
    getEmbeddedLabel: (value: string) => value,
    translate: async (value: string) => value,
    getMetadata: (key: string) => (key === 'Routes' ? new Map([['person', 'Person']]) : 'http://localhost'),
    translateCB: (value: string, _params: unknown, _language: string, publish: (value: string) => void) => {
      publish(value)
    }
  })
  const themeStore = writable({ language: 'en', dark: false })
  modules.set('@hcengineering/theme', { themeStore })
  const presentationExports = {
    ...plugin,
    getClient: () => client,
    getDocRules: () => rules,
    ActionContext: empty,
    addTxListener: jest.fn(),
    removeTxListener: jest.fn(),
    searchFor: async () => ({ items: [] }),
    reduceCalls: (fn: unknown) => fn,
    createQuery: () => ({
      query: (
        _class: unknown,
        query: { name?: { $like: string } },
        publish: (rows: OptionResult) => void,
        options?: OptionOptions
      ) => {
        publishLiveResult = publish
        queueMicrotask(() => {
          publish(liveResult(query, options))
        })
        return true
      }
    })
  }
  const runtimeQuery = presentationExports.createQuery
  modules.set('@hcengineering/presentation', presentationExports)
  modules.set(resolve(presentation, 'plugin'), plugin)
  modules.set('@hcengineering/view', plugin)
  modules.set(resolve(view, 'plugin'), plugin)
  modules.set(resolve(view, 'utils'), {
    restrictionStore: writable({ disableNavigation: false }),
    getObjectLinkFragment: async () => '/person'
  })
  modules.set(resolve(contacts, '../plugin'), plugin)
  const peopleById = writable(new Map(people.map((person) => [person._id, person])))
  modules.set(resolve(contacts, '..'), {
    getPersonByPersonRefStore: () => peopleById,
    employeeByIdStore: peopleById,
    getPersonTooltip: () => undefined
  })
  modules.set(resolve(contacts, '../workspaceMemberStatus'), {
    workspaceMemberStatusByAccountStore: writable(new Map())
  })
  modules.set(resolve(contacts, 'person/utils'), { getPreviewPopup: () => undefined })
  modules.set(resolve(contacts, 'Avatar.svelte'), { default: component('avatar', '<span data-testid="avatar"/>') })
  modules.set(resolve(tracker, '../plugin'), plugin)
  modules.set(resolve(tracker, '../utils'), { getPreviousAssignees: async () => [] })
  modules.set(resolve(tracker, '../issue-field-requirements'), { hasIssueAssignee: () => true })
  modules.set('@hcengineering/tracker', { TrackerEvents: {} })
  modules.set(resolve(contacts, 'icons/Person.svelte'), { default: empty })
  modules.set(resolve(ui, 'components/Lazy.svelte'), { default: component('lazy', '<slot/>') })

  const uiExports = {
    default: { ...plugin.default, metadata: { Routes: 'Routes' } },
    Button: button,
    ActionIcon: empty,
    EditWithIcon: input,
    Label: label,
    Icon: empty,
    Spinner: empty,
    IconCheck: empty,
    IconSearch: empty,
    deviceOptionsStore,
    themeStore,
    getPlatformAvatarColorDef: () => ({}),
    getPlatformAvatarColorForTextDef: () => ({}),
    getPanelURI: () => '/person',
    locationToUrl: (loc: string) => loc,
    parseLocation: () => ({ path: ['person'] }),
    closePopup: jest.fn(),
    closeTooltip: jest.fn(),
    navigate,
    checkAdaptiveMatching: (size: string) => size === 'sm',
    getEventPositionElement: (event: Event) => event.currentTarget,
    getFocusManager: () => undefined,
    registerFocus: () => ({ idx: -1 }),
    createFocusManager: () => ({ next: jest.fn() }),
    mouseAttractor: (fn: unknown) => fn,
    resizeObserver: () => ({}),
    tooltip: () => ({})
  }
  const tooltips = load(resolve(ui, 'tooltips.ts')) as typeof TooltipModule
  modules.set(resolve(ui, 'tooltips'), tooltips)
  Object.assign(uiExports, { tooltip: tooltips.tooltip, closeTooltip: tooltips.closeTooltip })
  const popups = load(resolve(ui, 'popups.ts')) as typeof PopupModule
  // jsdom cannot lay out the popup or parse the resulting zero-width calc expression.
  modules.set(resolve(ui, 'popups'), { ...popups, fitPopupElement: () => ({ props: {} }) })
  Object.assign(uiExports, popups)
  modules.set(ui, uiExports)
  const host = component(
    'picker-host',
    `<script>
      import { popupstore } from './popups'
      import PopupInstance from './components/PopupInstance.svelte'
    </script>
    {#each $popupstore as popup (popup.id)}
      <PopupInstance {popup} {...popup} top overlay zIndex={10000}/>
    {/each}`
  )
  mount(host as ComponentConstructor)
  let popup: { close: () => void } | undefined
  const unsubscribe = popups.popupstore.subscribe((items) => {
    popup = items[items.length - 1]
  })
  const exports = Object.assign(uiExports, {
    FocusHandler: load(resolve(ui, 'components/FocusHandler.svelte')).default,
    ListView: load(resolve(ui, 'components/ListView.svelte')).default
  })
  modules.set('@hcengineering/ui', exports)
  Object.assign(presentationExports, { NavLink: load(resolve(presentation, 'components/NavLink.svelte')).default })
  modules.set('@hcengineering/view-resources', {
    openDoc: jest.fn(),
    DocNavLink: load(resolve(view, 'components/DocNavLink.svelte')).default,
    ObjectMention: empty
  })
  modules.set('@hcengineering/contact-resources', {
    AssigneeBox: load(resolve(contacts, 'AssigneeBox.svelte')).default,
    AssigneePopup: load(resolve(contacts, 'AssigneePopup.svelte')).default,
    employeeRefByAccountUuidStore: writable(new Map())
  })

  function mountPicker (props: Record<string, unknown> = {}): MountedComponent {
    return mount(load(resolve(contacts, 'AssigneePopup.svelte')).default as ComponentConstructor, {
      selected: undefined,
      ...props
    })
  }

  function mountTrigger (): MountedComponent {
    return mount(load(resolve(contacts, 'AssigneeBox.svelte')).default as ComponentConstructor, {
      label: 'Assignee',
      value: undefined,
      shouldShowName: false
    })
  }

  async function flush (): Promise<void> {
    for (let i = 0; i < 20; i++) await tick()
  }

  return {
    findAll,
    liveResult,
    update,
    commit,
    mountPalette: (docs) => {
      const editor = load(resolve(tracker, 'issues/AssigneeEditor.svelte')).default
      const action = {
        label: 'Assignee',
        category: 'Tracker',
        context: {},
        actionPopup: editor,
        actionProps: { attribute: 'assignee', isAction: true, valueKey: 'object' }
      }
      Object.assign(plugin.default.class, { Action: 'Action' })
      Object.assign(presentationExports, {
        contextStore: writable({ getLastContext: () => undefined }),
        createQuery: () => {
          const query = runtimeQuery()
          return {
            query: (
              cls: unknown,
              filter: { name?: { $like: string } },
              publish: (rows: unknown[]) => void,
              options?: OptionOptions
            ) => {
              if (cls !== 'Action') return query.query(cls, filter, publish, options)
              publish([action])
              return true
            }
          }
        }
      })
      modules.set(resolve(view, 'selection'), {
        focusStore: writable({ focus: docs.length === 1 ? docs[0] : undefined }),
        selectionStore: writable({ docs: docs.length > 1 ? docs : [] })
      })
      modules.set(resolve(view, 'actions'), {
        filterActions: (_client: unknown, _doc: unknown, actions: unknown[]) => actions,
        getSelection: (focus: { focus?: typeof issue }, selection: { docs: Array<typeof issue> }) =>
          selection.docs.length > 0 ? selection.docs : [focus.focus]
      })
      modules.set(resolve(view, 'components/ObjectPresenter.svelte'), { default: empty })
      Object.assign(exports, {
        Component: component(
          'action-component',
          '<script>export let is;export let props;</script><svelte:component this={is} {...props} on:close/>'
        )
      })
      return mount(load(resolve(view, 'components/ActionsPopup.svelte')).default as ComponentConstructor)
    },
    openAction: (object) => {
      const editor = load(resolve(tracker, 'issues/AssigneeEditor.svelte')).default
      popups.showPopup(editor as ComponentType, { object, isAction: true }, 'top')
    },
    removePopup: () => popup?.close(),
    navigate,
    rules,
    mountEditor: (props) =>
      mount(load(resolve(tracker, 'issues/AssigneeEditor.svelte')).default as ComponentConstructor, {
        object: issue,
        avatarSize: 'card',
        shouldShowName: false,
        ...props
      }),
    publishLiveResult: (rows: OptionResult) => publishLiveResult?.(rows),
    mountPicker,
    mountTrigger,
    tooltipText: () => {
      let current: ReturnType<PickerFixture['tooltipText']> = {}
      tooltips.tooltipstore.subscribe(({ label, props }) => {
        current = { label, props }
      })()
      return current
    },
    flush,
    resize: (width: number) => {
      deviceOptionsStore.set(device(width))
    },
    destroy: () => {
      unsubscribe()
      for (const instance of mounted) instance.$destroy()
    }
  }
}

function buttonWithText (text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.trim() === text)
}

test('the compact assignee trigger and open picker keep their state when the viewport widens', async () => {
  const f = fixture(390)
  try {
    f.mountTrigger()
    const trigger = document.querySelector<HTMLButtonElement>('.avatar-trigger')
    expect(trigger).not.toBeNull()
    trigger?.focus()
    trigger?.click()
    await f.flush()

    const search = document.querySelector<HTMLInputElement>('input')!
    search.focus()
    search.value = 'First'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    f.resize(1440)
    await f.flush()

    expect(document.querySelector('input')).toBe(search)
    expect(search.value).toBe('First')
    expect(document.activeElement).toBe(search)
    buttonWithText('First person')?.click()
    await f.flush()
    expect(document.querySelector('input')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    trigger?.click()
    await f.flush()
    expect(document.querySelector('input')).not.toBeNull()
  } finally {
    f.destroy()
  }
})

test('a failed assignee option request can be retried from the picker', async () => {
  const f = fixture(390)
  try {
    f.liveResult.mockReturnValueOnce(Object.assign([], { total: -1 }))
    f.mountPicker()
    await f.flush()

    expect(document.querySelector('[role="alert"]')?.textContent).toContain('AssigneeLoadFailed')
    const retry = buttonWithText('RetryAssigneeLoad')
    expect(retry).toBeDefined()
    retry?.focus()
    retry?.click()
    await f.flush()

    expect(f.findAll).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="alert"]')).toBeNull()
    expect(buttonWithText('First person')).toBeDefined()
    expect(document.activeElement).toBe(document.querySelector('input'))

    buttonWithText('First person')?.focus()
    f.publishLiveResult(Object.assign([], { total: 0 }))
    await f.flush()
    expect(buttonWithText('First person')).toBeUndefined()
    expect(document.activeElement).toBe(document.querySelector('input'))
  } finally {
    f.destroy()
  }
})

test('counted assignee searches distinguish populated and empty success from failure and recovery', async () => {
  const f = fixture(390, true)
  try {
    f.mountPicker()
    await f.flush()
    expect(buttonWithText('First person')).toBeDefined()
    expect(document.querySelector('[role="alert"]')).toBeNull()

    const search = document.querySelector<HTMLInputElement>('input')!
    search.value = 'No match'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await f.flush()
    expect(buttonWithText('First person')).toBeUndefined()
    expect(document.querySelector('[role="alert"]')).toBeNull()

    f.liveResult.mockReturnValueOnce(Object.assign([], { total: -1 }))
    search.value = 'First'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await f.flush()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('AssigneeLoadFailed')
    buttonWithText('RetryAssigneeLoad')?.click()
    await f.flush()

    expect(f.findAll).toHaveBeenCalledWith('Employee', expect.anything(), expect.objectContaining({ total: true }))
    expect(buttonWithText('First person')).toBeDefined()
    expect(document.querySelector('[role="alert"]')).toBeNull()
  } finally {
    f.destroy()
  }
})

test.each([
  ['assigned', 'one', 'AssignedTo', { value: 'First person' }, 'Assignee: First person'],
  ['unassigned', null, 'Unassigned', undefined, 'Assignee: Unassigned']
])('the %s avatar explains itself on hover and to screen readers', async (_state, assignee, label, props, name) => {
  const f = fixture(1440)
  try {
    const editor = f.mountEditor({ object: { ...issue, assignee } })
    await f.flush()
    const trigger = document.querySelector<HTMLButtonElement>('.avatar-trigger')!
    expect(trigger.getAttribute('aria-label')).toBe(name)

    editor.$set({ readonly: true })
    await f.flush()
    trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(f.tooltipText()).toMatchObject({ label, props })

    trigger.click()
    await f.flush()
    expect(document.querySelector('.popup')).toBeNull()

    editor.$set({ readonly: false })
    await f.flush()
    trigger.click()
    await f.flush()
    expect(document.querySelector('.popup')).not.toBeNull()
    expect(f.tooltipText().label).toBeUndefined()
  } finally {
    f.destroy()
  }
})

test('the assigned board avatar has one focus stop and opens only the picker', async () => {
  const f = fixture(390)
  try {
    f.mountEditor({ object: { ...issue, assignee: 'one' } })
    await f.flush()
    const avatar = document.querySelector<HTMLElement>('[data-testid="avatar"]')!
    avatar.click()
    await f.flush()
    expect(f.navigate).not.toHaveBeenCalled()
    expect(document.querySelectorAll('input')).toHaveLength(1)
    expect(avatar.closest('button')?.querySelector('a[href], button, [tabindex="0"]')).toBeNull()
  } finally {
    f.destroy()
  }
})

test.each(['replacement', 'readonly', 'disableEdit', 'disableUnset'] as const)(
  'an open assignee picker cannot write after %s',
  async (change) => {
    const f = fixture(390)
    try {
      const editor = f.mountEditor({ object: { ...issue, assignee: change === 'disableUnset' ? 'one' : null } })
      const trigger = document.querySelector<HTMLButtonElement>('.avatar-trigger')!
      trigger.click()
      await f.flush()
      const option = buttonWithText('First person')
      expect(option).toBeDefined()

      if (change === 'replacement') editor.$set({ object: { ...issue, _id: 'issue-b' } })
      if (change === 'readonly') editor.$set({ readonly: true })
      if (change === 'disableEdit') f.rules.disableEdit = true
      if (change === 'disableUnset') f.rules.disableUnset = true
      await f.flush()

      option?.click()
      await f.flush()
      expect(f.update).not.toHaveBeenCalled()
    } finally {
      f.destroy()
    }
  }
)

test('an unchanged editor accepts a selection for its original issue', async () => {
  const f = fixture(390)
  try {
    f.mountEditor({})
    document.querySelector<HTMLButtonElement>('.avatar-trigger')?.click()
    await f.flush()
    buttonWithText('First person')?.click()
    await f.flush()
    expect(f.update).toHaveBeenCalledTimes(1)
    expect(f.update).toHaveBeenCalledWith(issue, { assignee: 'one' })
  } finally {
    f.destroy()
  }
})

test('the assignee action ignores a selection after its issue changes', async () => {
  const f = fixture(390)
  try {
    const editor = f.mountEditor({ isAction: true })
    await f.flush()
    editor.$set({ object: { ...issue, _id: 'issue-b' } })
    await f.flush()
    const option = buttonWithText('First person')
    expect(option).toBeDefined()
    option?.click()
    await f.flush()
    expect(f.update).not.toHaveBeenCalled()
  } finally {
    f.destroy()
  }
})

describe.each(['avatar', 'bulk'])('%s assignee picker', (entry) => {
  const assigned = { ...issue, assignee: 'one' }
  const docs = [assigned, { ...assigned, _id: 'issue-b' }]

  async function open (f: PickerFixture): Promise<HTMLButtonElement> {
    let trigger: HTMLButtonElement
    if (entry === 'avatar') {
      f.mountEditor({ object: assigned })
      await f.flush()
      trigger = document.querySelector<HTMLButtonElement>('.avatar-trigger')!
      trigger.focus()
      trigger.click()
    } else {
      trigger = document.body.appendChild(document.createElement('button'))
      trigger.focus()
      f.openAction(docs)
    }
    await f.flush()
    expect(buttonWithText('First person')?.getAttribute('aria-pressed')).toBe('true')
    document.querySelector('input')!.focus()
    return trigger
  }

  test.each(['Cancel', 'Escape', 'backdrop', 'destroy'])('%s dismisses without writing', async (path) => {
    const f = fixture(390)
    try {
      const trigger = await open(f)
      if (path === 'Cancel') (buttonWithText('Cancel') ?? buttonWithText('Done'))!.click()
      if (path === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      if (path === 'backdrop') document.querySelector<HTMLElement>('.modal-overlay')!.click()
      if (path === 'destroy') f.removePopup()
      await f.flush()
      expect(f.update).not.toHaveBeenCalled()
      expect(f.commit).not.toHaveBeenCalled()
      expect(document.querySelector('.popup')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      f.destroy()
      document.body.replaceChildren()
    }
  })

  test('a history event alone leaves the picker to its owner', async () => {
    const f = fixture(390)
    try {
      await open(f)
      window.dispatchEvent(new PopStateEvent('popstate'))
      await f.flush()
      expect(document.querySelector('.popup')).not.toBeNull()
      expect(f.update).not.toHaveBeenCalled()
      expect(f.commit).not.toHaveBeenCalled()
    } finally {
      f.destroy()
      document.body.replaceChildren()
    }
  })

  test('widening with Cancel focused moves focus to the open search', async () => {
    const f = fixture(390)
    try {
      await open(f)
      const search = document.querySelector('input')!
      const cancel = buttonWithText('Cancel')!
      cancel.focus()
      expect(document.activeElement).toBe(cancel)

      f.resize(1440)
      await f.flush()

      expect(cancel.isConnected).toBe(false)
      expect(document.querySelector('input')).toBe(search)
      expect(document.activeElement).toBe(search)
      expect(f.update).not.toHaveBeenCalled()
    } finally {
      f.destroy()
      document.body.replaceChildren()
    }
  })

  test('explicit deselection still clears the selected issues', async () => {
    const f = fixture(390)
    try {
      await open(f)
      buttonWithText('First person')!.click()
      await f.flush()
      const targets = entry === 'avatar' ? [assigned] : docs
      expect(f.update.mock.calls).toEqual(targets.map((doc) => [doc, { assignee: null }]))
      expect(f.commit).toHaveBeenCalledTimes(1)
      expect(document.querySelector('.popup')).toBeNull()
    } finally {
      f.destroy()
      document.body.replaceChildren()
    }
  })
})

test.each([1, 2])('palette Back refocuses the search for %i selected issues', async (count) => {
  const f = fixture(390)
  try {
    f.mountPalette([issue, { ...issue, _id: 'issue-b' }].slice(0, count))
    await f.flush()
    const search = document.querySelector<HTMLInputElement>('.actionsInput')!
    expect(document.activeElement).toBe(search)
    search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Enter' }))
    await f.flush()

    expect(search.isConnected).toBe(false)
    expect(buttonWithText('First person')).toBeDefined()
    const back = buttonWithText('Back')!
    back.focus()
    expect(document.activeElement).toBe(back)
    const canActivate = back.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'Enter', key: 'Enter' })
    )
    // jsdom does not synthesize the native button click after Enter.
    back.click()
    await f.flush()

    expect(back.isConnected).toBe(false)
    const restoredSearch = document.querySelector('.actionsInput')
    expect(restoredSearch).not.toBeNull()
    expect(document.activeElement).toBe(restoredSearch)
    expect(canActivate).toBe(true)
    expect(f.update).not.toHaveBeenCalled()
    expect(f.commit).not.toHaveBeenCalled()
  } finally {
    f.destroy()
  }
})

test('Enter during IME composition does not select an assignee', async () => {
  const f = fixture(390)
  try {
    f.openAction([issue])
    await f.flush()
    const search = document.querySelector('input')!
    for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
      search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Enter', ...options }))
      await f.flush()
      expect(f.update).not.toHaveBeenCalled()
      expect(search.isConnected).toBe(true)
    }
    search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Enter' }))
    await f.flush()
    expect(f.commit).toHaveBeenCalledTimes(1)
  } finally {
    f.destroy()
  }
})

test('late categories cannot restore a stale option after a new search', async () => {
  const f = fixture(390)
  try {
    let finish!: (refs: string[]) => void
    const pending = new Promise<string[]>((resolve) => {
      finish = resolve
    })
    const func = jest.fn(async (): Promise<string[]> => []).mockReturnValueOnce(pending)
    f.mountPicker({ categories: [{ label: 'Members', func }] })
    await f.flush()
    expect(func).toHaveBeenCalledTimes(1)
    const search = document.querySelector('input')!
    search.value = 'No match'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await f.flush()
    expect(func).toHaveBeenCalledTimes(2)
    finish(['one'])
    await f.flush()
    expect(buttonWithText('First person')).toBeUndefined()
    expect(document.querySelector('[role="alert"]')).toBeNull()
  } finally {
    f.destroy()
  }
})

test('long assignee names use wrapping only in compact mode', async () => {
  const f = fixture(390)
  try {
    const name = 'LongName'.repeat(20)
    f.liveResult.mockReturnValueOnce(Object.assign([{ ...people[0], name }], { total: 1 }))
    f.mountPicker()
    await f.flush()
    expect(buttonWithText(name)!.querySelector('.label.wrap')).not.toBeNull()
    f.resize(1440)
    await f.flush()
    expect(buttonWithText(name)!.querySelector('.label.overflow-label')).not.toBeNull()
  } finally {
    f.destroy()
  }
})

test.each(['rejection', 'false result'])('an action allows the same choice after %s', async (failure) => {
  const f = fixture(390)
  try {
    if (failure === 'rejection') f.commit.mockRejectedValueOnce(new Error('Save failed'))
    else f.commit.mockResolvedValueOnce({ result: false })
    f.openAction([issue, { ...issue, _id: 'issue-b' }])
    await f.flush()
    buttonWithText('First person')!.click()
    await f.flush()
    expect(buttonWithText('First person')?.getAttribute('aria-pressed')).toBe('false')
    buttonWithText('First person')!.click()
    await f.flush()
    expect(f.update.mock.calls.map((call) => call[1])).toEqual(Array(4).fill({ assignee: 'one' }))
    expect(f.commit).toHaveBeenCalledTimes(2)
    expect(document.querySelector('.popup')).toBeNull()
  } finally {
    f.destroy()
  }
})

test('destroying the avatar owner also removes its detached picker', async () => {
  const f = fixture(390)
  try {
    const owner = f.mountEditor({ object: { ...issue, assignee: 'one' } })
    document.querySelector<HTMLButtonElement>('.avatar-trigger')!.click()
    await f.flush()
    expect(document.querySelector('input')).not.toBeNull()
    owner.$destroy()
    await f.flush()
    expect(document.querySelector('.popup')).toBeNull()
    expect(f.update).not.toHaveBeenCalled()
    expect(f.commit).not.toHaveBeenCalled()
  } finally {
    f.destroy()
  }
})

test('the avatar can retry the same choice after a rejected save', async () => {
  const f = fixture(390)
  try {
    f.commit.mockRejectedValueOnce(new Error('Save failed'))
    f.mountEditor({})
    for (let attempt = 0; attempt < 2; attempt++) {
      document.querySelector<HTMLButtonElement>('.avatar-trigger')!.click()
      await f.flush()
      expect(buttonWithText('First person')?.getAttribute('aria-pressed')).toBe('false')
      buttonWithText('First person')!.click()
      await f.flush()
    }
    expect(f.commit).toHaveBeenCalledTimes(2)
  } finally {
    f.destroy()
  }
})
