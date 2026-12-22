// SPDX-License-Identifier: EPL-2.0
import { dirname, resolve } from 'node:path'
import type { Writable } from 'svelte/store'

import { componentRuntime } from './svelte-component'
import type { ComponentConstructor, MountedComponent } from './svelte-component'

const ui = resolve(__dirname, '..')
const contacts = resolve(ui, '../../../plugins/contact-resources/src/components')
const people = [{ _id: 'one', name: 'First person' }]

type OptionResult = typeof people & { total: number }

interface PickerFixture {
  findAll: jest.Mock<Promise<OptionResult>, []>
  liveResult: jest.Mock<OptionResult, []>
  publishLiveResult: (rows: OptionResult) => void
  mountPicker: (props?: Record<string, unknown>) => MountedComponent
  mountTrigger: () => MountedComponent
  flush: () => Promise<void>
  resize: (width: number) => void
  destroy: () => void
}

function fixture (width: number): PickerFixture {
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
  const user = component('user', '<script>export let value;</script>{value.name}')
  const strings = new Proxy({}, { get: (_, key) => String(key) })
  const plugin = { default: { mixin: { Employee: 'Employee' }, string: strings, icon: {} } }
  const result = (): OptionResult => Object.assign([...people], { total: people.length })
  const findAll = jest.fn(async () => result())
  const liveResult = jest.fn(result)
  let publishLiveResult: ((rows: OptionResult) => void) | undefined
  const client = { getHierarchy: () => ({}), client: { findAll } }
  const mounted = new Set<MountedComponent>()
  const mount = (Component: ComponentConstructor, props: Record<string, unknown> = {}): MountedComponent => {
    const instance = new Component({ target: document.body, props })
    mounted.add(instance)
    return instance
  }

  modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  modules.set('@hcengineering/contact', {
    ...plugin,
    getCurrentEmployee: () => 'one',
    getFieldSearch: (_h: unknown, _class: unknown, _field: unknown, search: string) => ({
      like: search,
      matches: (name: string) => name.includes(search)
    })
  })
  modules.set('@hcengineering/core', {
    getObjectValue: (key: 'name', person: (typeof people)[number]) => person[key]
  })
  modules.set('@hcengineering/platform', {
    getEmbeddedLabel: (value: string) => value,
    translateCB: (value: string, _params: unknown, _language: string, publish: (value: string) => void) => {
      publish(value)
    }
  })
  modules.set('@hcengineering/theme', { themeStore: writable({ language: 'en' }) })
  modules.set('@hcengineering/presentation', {
    ...plugin,
    getClient: () => client,
    reduceCalls: (fn: unknown) => fn,
    createQuery: () => ({
      query: (_class: unknown, _query: unknown, publish: (rows: OptionResult) => void) => {
        publishLiveResult = publish
        queueMicrotask(() => {
          publish(liveResult())
        })
        return true
      }
    })
  })
  modules.set('@hcengineering/view', plugin)
  modules.set('@hcengineering/view-resources', { openDoc: jest.fn() })
  modules.set(resolve(contacts, '../plugin'), plugin)
  modules.set(resolve(contacts, '..'), { getPersonByPersonRefStore: () => writable(new Map()) })
  modules.set(resolve(contacts, 'icons/Person.svelte'), { default: empty })
  modules.set(resolve(contacts, 'UserInfo.svelte'), { default: user })
  modules.set(resolve(contacts, 'EmployeePresenter.svelte'), {
    default: component('employee', '<script>export let onEmployeeEdit;</script><span on:click={onEmployeeEdit}/>')
  })
  modules.set(resolve(ui, 'components/Lazy.svelte'), { default: component('lazy', '<slot/>') })

  const uiExports = {
    ...plugin,
    Button: button,
    ActionIcon: empty,
    EditWithIcon: input,
    Label: label,
    Icon: empty,
    Spinner: empty,
    IconCheck: empty,
    IconSearch: empty,
    deviceOptionsStore,
    checkAdaptiveMatching: (size: string) => size === 'sm',
    getEventPositionElement: (event: Event) => event.currentTarget,
    getFocusManager: () => undefined,
    registerFocus: () => ({ idx: -1 }),
    createFocusManager: () => ({ next: jest.fn() }),
    showPopup: (
      Component: ComponentConstructor,
      props: Record<string, unknown>,
      _anchor: unknown,
      onClose: (value: unknown) => void
    ) => {
      const instance = mount(Component, props)
      instance.$on('close', (event) => {
        onClose(event.detail)
        mounted.delete(instance)
        instance.$destroy()
      })
    },
    mouseAttractor: (fn: unknown) => fn,
    resizeObserver: () => ({}),
    tooltip: () => ({})
  }
  modules.set(ui, uiExports)
  const exports = Object.assign(uiExports, {
    FocusHandler: load(resolve(ui, 'components/FocusHandler.svelte')).default,
    ListView: load(resolve(ui, 'components/ListView.svelte')).default
  })
  modules.set('@hcengineering/ui', exports)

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
    for (let i = 0; i < 10; i++) await tick()
  }

  return {
    findAll,
    liveResult,
    publishLiveResult: (rows: OptionResult) => publishLiveResult?.(rows),
    mountPicker,
    mountTrigger,
    flush,
    resize: (width: number) => {
      deviceOptionsStore.set(device(width))
    },
    destroy: () => {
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
    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Assignee"]')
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
