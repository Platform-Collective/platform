// SPDX-License-Identifier: EPL-2.0
import { dirname, resolve } from 'node:path'
import { componentRuntime } from './svelte-component'
import type { ComponentConstructor } from './svelte-component'

interface Action {
  id: string
  label: string
  callback: () => void
}

const components = resolve(__dirname, '../components')


function fixture (): ReturnType<typeof componentRuntime> {
  const f = componentRuntime()
  const buttonPath = resolve(components, 'Button.svelte')
  const buttonDir = dirname(buttonPath)
  const runtime = resolve(require.resolve('svelte/package.json'), '../src/runtime')
  const { writable } = f.load(resolve(runtime, 'store/index.js')) as {
    writable: <T>(value: T) => unknown
  }
  const empty = f.evaluate('<span class="icon"></span>', 'empty.svelte').default
  const text = f.evaluate(
    `<script>export let label = '';export let params = {};</script>` +
      '<span class="text">{label}{JSON.stringify(params)}</span>',
    'header-text.svelte'
  ).default
  // Services are registered first; the two real buttons join them once they are loaded.
  const services: Record<string, unknown> = {
    checkAdaptiveMatching: () => false,
    deviceOptionsStore: writable({ size: 'lg' }),
    themeStore: writable({ language: 'en' }),
    Loading: empty,
    Label: text,
    Icon: empty,
    SelectPopup: empty,
    IconAdd: 'add',
    IconDropdown: 'dropdown',
    eventToHTMLElement: (event: MouseEvent) => event.currentTarget,
    showPopup: jest.fn()
  }
  f.modules.set(resolve(buttonDir, '..'), services)
  f.modules.set(resolve(buttonDir, '../index'), services)
  f.modules.set(resolve(buttonDir, '../focus'), {
    registerFocus: () => ({ idx: -1, focusManager: undefined })
  })
  f.modules.set(resolve(buttonDir, '../tooltips'), { tooltip: () => ({}) })
  f.modules.set(resolve(buttonDir, '../types'), {})
  f.modules.set(resolve(buttonDir, './Icon.svelte'), { default: empty })
  f.modules.set(resolve(buttonDir, './Spinner.svelte'), { default: empty })
  f.modules.set(resolve(buttonDir, './Label.svelte'), { default: text })
  f.modules.set('@hcengineering/theme', { themeStore: services.themeStore })
  f.modules.set(resolve(buttonDir, '../plugin'), { default: { string: { MoreActions: 'More actions' } } })
  f.modules.set(resolve(buttonDir, './ModernPopup.svelte'), { default: empty })
  f.modules.set('fast-equals', { deepEqual: Object.is })
  f.modules.set('@hcengineering/analytics', { Analytics: { handleEvent: jest.fn() } })
  f.modules.set('@hcengineering/core', {
    getCurrentAccount: () => ({ role: 'User' }),
    hasAccountRole: () => true,
    checkPermission: async () => false
  })
  // Labels are passed through untranslated, so the assertions see the keys.
  f.modules.set('@hcengineering/platform', {
    translateCB: (label: string, _params: unknown, _language: string, callback: (value: string) => void) => {
      callback(label)
    }
  })
  services.Button = f.load(buttonPath).default
  services.ButtonWithDropdown = f.load(resolve(components, 'ButtonWithDropdown.svelte')).default
  f.modules.set('@hcengineering/ui', {
    default: { string: { MoreActions: 'More actions' } },
    ButtonMenu: f.load(resolve(components, 'ButtonMenu.svelte')).default,
    IconMoreV: empty
  })
  f.modules.set('@hcengineering/view', {
    default: { icon: { Eye: empty, EyeCrossed: empty, CheckCircle: empty } }
  })
  return f
}

test('names the dropdown in the desktop header', async () => {
  const runtime = fixture()
  const HeaderButton = runtime.load(resolve(components, 'HeaderButton.svelte')).default as ComponentConstructor
  const actions: Action[] = [
    { id: 'issue', label: 'New issue', callback: jest.fn() },
    { id: 'project', label: 'New project', callback: jest.fn() }
  ]
  const target = document.createElement('div')
  const header = new HeaderButton({
    target,
    props: { client: {}, mainActionId: 'issue', visibleActions: ['issue', 'project'], actions }
  })
  try {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await runtime.tick()
    const buttons = target.querySelectorAll('button')
    expect(buttons[0]?.textContent).toContain('New issue')
    expect(buttons[1]?.getAttribute('aria-label')).toBe('More actions')
  } finally {
    header.$destroy()
  }
})

test('names the icon-only Inbox menu', async () => {
  const runtime = fixture()
  const src = resolve(__dirname, '../../../../plugins/notification-resources/src')
  runtime.modules.set(resolve(src, 'plugin'), {
    default: { string: { MarkReadAll: 'Read', MarkUnreadAll: 'Unread', ArchiveAll: 'Archive' } }
  })
  runtime.modules.set(resolve(src, 'utils'), {})
  const component = resolve(src, 'components/inbox/InboxMenuButton.svelte')
  const Menu = runtime.load(component).default as ComponentConstructor
  const target = document.createElement('div')
  const menu = new Menu({ target })
  try {
    await runtime.tick()
    expect(target.querySelector('button')?.getAttribute('aria-label')).toBe('More actions')
  } finally {
    menu.$destroy()
  }
})
