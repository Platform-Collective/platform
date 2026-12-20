/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

import type { ComponentConstructor } from './svelte-component'
import { createInboxRuntime, mountPopup, pressEnter, pressKey, cleanup } from './menu-test-helpers'

interface HeaderFixture {
  button: HTMLButtonElement
  settle: () => Promise<void>
}

const ui = resolve(__dirname, '..')
const components = resolve(ui, 'components')
const inboxComponents = resolve(__dirname, '../../../../plugins/inbox-resources/src/components')
const moreActionsLabel = 'ui:string:MoreActions'
const moreActions = 'More actions'
const strings = {
  Inbox: 'inbox:string:Inbox',
  ReadAll: 'inbox:string:ReadAll',
  ClearAll: 'inbox:string:ClearAll',
  Clearing: 'inbox:string:Clearing',
  Reading: 'inbox:string:Reading'
}
const entries = [strings.ReadAll, strings.ClearAll]

function menuEntries (): Array<string | null> {
  return Array.from(document.querySelectorAll('.hulyPopup-row__label')).map((entry) => entry.textContent)
}

/** Runs the real communication Inbox header, menu button and popup portal; only services are substitutes. */
async function mountInboxHeader (): Promise<HeaderFixture> {
  const { runtime, services, empty } = createInboxRuntime(moreActionsLabel, moreActions)
  runtime.modules.set('@hcengineering/core', { SortingOrder: { Ascending: 0 } })
  runtime.modules.set('@hcengineering/presentation', {
    getCommunicationClient: () => ({ findNotificationContexts: async () => [] })
  })
  runtime.modules.set('@hcengineering/notification-resources', {
    InboxNotificationsClientImpl: {
      getClient: () => ({ readAllNotifications: async () => {}, removeAllNotifications: async () => {} })
    }
  })
  runtime.modules.set('@hcengineering/view', {
    default: { icon: { CheckCircle: empty }, string: { MoreActions: moreActionsLabel } }
  })
  Object.assign(services, runtime.load(resolve(ui, 'popups.ts')), runtime.load(resolve(ui, 'tooltips.ts')))
  Object.assign(services, {
    ButtonMenu: runtime.load(resolve(components, 'ButtonMenu.svelte')).default,
    IconDelete: empty,
    IconMoreV: runtime.load(resolve(components, 'icons/MoreV.svelte')).default,
    IconSettings: empty,
    Label: empty,
    Loading: empty,
    ModernButton: empty
  })
  runtime.modules.set('@hcengineering/ui', { ...services, default: { string: { MoreActions: moreActionsLabel } } })
  runtime.modules.set(resolve(inboxComponents, '../plugin'), { default: { string: strings } })
  runtime.modules.set(resolve(inboxComponents, 'InboxViewSettings.svelte'), { default: empty })

  mountPopup(runtime)

  const target = document.createElement('div')
  document.body.append(target)
  const InboxHeader = runtime.load(resolve(inboxComponents, 'InboxHeader.svelte')).default as ComponentConstructor
  cleanup.push(new InboxHeader({ target }))

  await runtime.tick()
  const button = target.querySelector<HTMLButtonElement>('button.hulyButton')
  if (button === null) {
    throw new Error('The communication Inbox header did not render its menu button')
  }
  return { button, settle: runtime.tick }
}

afterEach(() => {
  for (const component of cleanup.splice(0).reverse()) component.$destroy()
  document.body.replaceChildren()
})

test('names the communication Inbox menu before opening and after Escape', async () => {
  const { button, settle } = await mountInboxHeader()

  expect(button.textContent?.trim()).toBe('')
  expect(button.getAttribute('aria-label')).toBe(moreActions)

  button.focus()
  expect(document.activeElement).toBe(button)
  pressEnter(button)
  await settle()
  expect(menuEntries()).toEqual(entries)

  pressKey('Escape')
  await settle()
  expect(menuEntries()).toEqual([])
  expect(button.getAttribute('aria-label')).toBe(moreActions)
})
