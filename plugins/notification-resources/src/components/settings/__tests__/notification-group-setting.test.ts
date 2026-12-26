/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface Setting {
  _id: string
  attachedTo: string
  type: string
  enabled: boolean
}

interface Component {
  $destroy: () => void
  $set: (props: Record<string, unknown>) => void
}

interface Popup {
  action: () => Promise<void>
}

const settingsDir = resolve(__dirname, '..')
const { componentRuntime } = require(
  resolve(__dirname, '../../../../../../packages/ui/src/__test__/svelte-component')
) as {
  componentRuntime: () => {
    modules: Map<string, unknown>
    load: (filename: string) => Record<string, unknown>
    evaluate: (source: string, filename: string) => Record<string, unknown>
    tick: () => Promise<void>
  }
}

const inbox = { _id: 'inbox', label: 'Inbox', defaultEnabled: true, order: 0 }
const push = { _id: 'push', label: 'Push', defaultEnabled: true, order: 1, isAvailableFn: 'pushAvailable' }
const event = { _id: 'new-issue', label: 'New issue', defaultEnabled: true }
const override: Setting = { _id: 'chosen', type: event._id, attachedTo: inbox._id, enabled: false }
const pushOverride: Setting = { ...override, _id: 'push-choice', attachedTo: push._id, enabled: true }
const otherGroup: Setting = { _id: 'other', type: 'other-event', attachedTo: inbox._id, enabled: false }

function byType (rows: Setting[]): Map<string, Setting[]> {
  const map = new Map<string, Setting[]>()
  for (const row of rows) map.set(row.type, [...(map.get(row.type) ?? []), row])
  return map
}

function fixture (
  width: number,
  stored: Setting[] = [],
  enabled: boolean | null = true
): {
  cellToggle: (channel?: string) => HTMLInputElement | null
  onlyChanged: () => void
  hasText: (key: string) => boolean
  button: (key: string, channel?: string) => HTMLButtonElement | undefined
  confirm: () => Promise<void>
  setDefaults: (value: boolean) => void
  reload: () => void
  rows: () => Setting[]
  requestPermission: jest.Mock
  settle: () => Promise<void>
  destroy: () => void
} {
  const widthDescriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth')
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  const { evaluate, load, modules, tick } = componentRuntime()
  const widgets = (name: string, template: string): unknown => evaluate(template, resolve(settingsDir, name)).default
  const grid = widgets(
    'Grid.svelte',
    '<script>export let column; export let columnGap; export let rowGap;</script><div class="grid"><slot /></div>'
  )
  const label = widgets('Label.svelte', '<script>export let label;</script><span>{label}</span>')
  const toggle = widgets(
    'Toggle.svelte',
    '<script>export let checked; export let label; export let size;</script><input type="checkbox" aria-label={label} {checked} on:change />'
  )
  const button = widgets(
    'Button.svelte',
    '<script>export let label; export let disabled = false;</script><button {disabled} on:click>{label}</button>'
  )
  const strings = new Proxy<Record<string, string>>({}, { get: (_target, key) => String(key) })
  const requestPermission = jest.fn()
  const target = document.createElement('div')
  document.body.append(target)
  let popup: Popup | undefined
  let component: Component
  let rows = stored
  let workspaceEnabled = enabled

  const client = {
    getModel: () => ({
      findAllSync: (cls: string) => {
        if (cls === 'NotificationProvider') return [inbox, push]
        if (cls === 'NotificationType') return [event]
        return []
      }
    }),
    apply: () => {
      const removed = new Set<string>()
      return {
        remove: async (row: Setting) => removed.add(row._id),
        commit: async () => {
          rows = rows.filter((row) => !removed.has(row._id))
          component.$set({ settings: byType(rows) })
          return { result: true }
        }
      }
    }
  }

  modules.set('@hcengineering/core', {
    toIdMap: (docs: Array<{ _id: string }>) => new Map(docs.map((doc) => [doc._id, doc]))
  })
  modules.set('@hcengineering/notification', {
    findWorkspaceNotificationTypeSetting: (settings: Setting[], provider: string, type: string) =>
      settings.find((row) => row.type === type && row.attachedTo === provider),
    resolveNotificationTypeEnabled: (type: typeof event, _provider: string, user?: Setting, workspace?: Setting) =>
      user?.enabled ?? workspace?.enabled ?? type.defaultEnabled
  })
  modules.set('@hcengineering/platform', { getResource: async () => () => true })
  modules.set('@hcengineering/presentation', { getClient: () => client, MessageBox: label })
  modules.set('@hcengineering/ui', {
    Grid: grid,
    Label: label,
    ModernToggle: toggle,
    Button: button,
    showPopup: (_box: unknown, props: Popup) => {
      popup = props
    }
  })
  modules.set(resolve(settingsDir, '../../plugin'), { default: { class: strings, string: strings } })
  modules.set(resolve(settingsDir, '../../utils'), {
    providersSettings: {
      subscribe: (run: (rows: Setting[]) => void) => {
        run([])
        return () => {}
      }
    }
  })
  const Matrix = load(resolve(settingsDir, 'NotificationGroupSetting.svelte')).default as new (options: {
    target: HTMLElement
    props: Record<string, unknown>
  }) => Component

  function defaults (): Map<string, Setting[]> {
    return workspaceEnabled === null
      ? new Map()
      : byType([{ ...override, _id: 'workspace-default', enabled: workspaceEnabled }])
  }

  function mount (): void {
    component = new Matrix({
      target,
      props: { group: 'issues', settings: byType(rows), workspaceSettings: defaults() }
    })
  }

  const originalNotification = Object.getOwnPropertyDescriptor(window, 'Notification')
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission: 'default', requestPermission }
  })
  mount()
  return {
    cellToggle: (channel = 'Inbox') => target.querySelector(`input[aria-label="${channel}"]`),
    onlyChanged: () => target.querySelector<HTMLInputElement>('input[aria-label="OnlyChangedNotifications"]')?.click(),
    hasText: (key) => target.textContent?.includes(key) ?? false,
    button: (key, channel) => {
      const scope =
        channel === undefined ? target : target.querySelector(`input[aria-label="${channel}"]`)?.closest('.toggle')
      return Array.from(scope?.querySelectorAll('button') ?? []).find((element) => element.textContent === key)
    },
    confirm: async () => {
      if (popup === undefined) throw new Error('No reset confirmation opened')
      await popup.action()
    },
    setDefaults: (value) => {
      workspaceEnabled = value
      component.$set({ workspaceSettings: defaults() })
    },
    reload: () => {
      component.$destroy()
      mount()
    },
    rows: () => rows,
    requestPermission,
    settle: async () => {
      await tick()
      await tick()
    },
    destroy: () => {
      component.$destroy()
      target.remove()
      if (widthDescriptor !== undefined) Object.defineProperty(window, 'innerWidth', widthDescriptor)
      if (originalNotification === undefined) Reflect.deleteProperty(window, 'Notification')
      else Object.defineProperty(window, 'Notification', originalNotification)
    }
  }
}

it.each([390, 1440])('shows and updates inherited values without personal overrides at %i px', async (width) => {
  const page = fixture(width)
  try {
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(true)
    expect(page.hasText('WorkspaceDefault')).toBe(true)
    expect(page.button('ResetToWorkspaceDefault')).toBeUndefined()
    page.setDefaults(false)
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(false)
    expect(page.hasText('WorkspaceDefault')).toBe(true)
    expect(page.cellToggle('Push')).not.toBeNull()
    expect(page.requestPermission).not.toHaveBeenCalled()
  } finally {
    page.destroy()
  }
})

it('removes a differing personal override and follows the current default after reopening settings', async () => {
  const page = fixture(1440, [override])
  try {
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(false)
    expect(page.hasText('Personal')).toBe(true)
    const reset = page.button('ResetToWorkspaceDefault')
    expect(reset).toBeDefined()
    reset?.click()
    await page.settle()
    expect(page.rows()).toEqual([])
    expect(page.cellToggle()?.checked).toBe(true)
    page.setDefaults(false)
    page.reload()
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(false)
    expect(page.hasText('WorkspaceDefault')).toBe(true)
    expect(page.cellToggle('Push')).not.toBeNull()
    expect(page.requestPermission).not.toHaveBeenCalled()
  } finally {
    page.destroy()
  }
})

it('keeps grouped reset available for a stored choice equal to the current workspace default', async () => {
  const page = fixture(390, [override, pushOverride, otherGroup], false)
  try {
    await page.settle()
    expect(page.hasText('WorkspaceDefault')).toBe(true)
    expect(page.hasText('Personal')).toBe(false)
    expect(page.button('ResetToWorkspaceDefault')).toBeUndefined()
    page.onlyChanged()
    await page.settle()
    expect(page.cellToggle()).toBeNull()
    const reset = page.button('ResetNotificationGroup')
    expect(reset).toBeDefined()
    reset?.click()
    expect(page.rows()).toEqual([override, pushOverride, otherGroup])
    await page.confirm()
    await page.settle()
    expect(page.rows()).toEqual([otherGroup])
    expect(page.button('ResetNotificationGroup')).toBeUndefined()
    page.onlyChanged()
    page.setDefaults(true)
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(true)
  } finally {
    page.destroy()
  }
})

it('restores the built-in default when the workspace has no override', async () => {
  const page = fixture(390, [override], null)
  try {
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(false)
    expect(page.hasText('Personal')).toBe(true)
    const reset = page.button('ResetNotificationGroup', 'Inbox')
    expect(reset).toBeDefined()
    reset?.click()
    await page.settle()
    expect(page.cellToggle()?.checked).toBe(true)
    expect(page.hasText('ModelDefault')).toBe(true)
    expect(page.rows()).toEqual([])
  } finally {
    page.destroy()
  }
})
