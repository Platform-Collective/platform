/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import type { IntlString } from '@hcengineering/platform'
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'
import type { Action } from '../types'

it('completes an asynchronous action after the menu closes', async () => {
  const runtime = componentRuntime()
  const stub = { default: runtime.evaluate('', 'empty.svelte').default }
  runtime.modules.set('@hcengineering/core', { generateId: () => 'menu' })
  runtime.modules.set('../plugin', { default: { string: { NoActionsDefined: 'No actions' } } })
  runtime.modules.set('../popups', { closePopup: jest.fn(), showPopup: jest.fn() })
  runtime.modules.set('../types', {})
  runtime.modules.set('../resize', { resizeObserver: () => ({}) })
  runtime.modules.set('./Icon.svelte', stub)
  runtime.modules.set('./Label.svelte', stub)
  runtime.modules.set('./MouseSpeedTracker.svelte', stub)

  let copied = ''
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string): Promise<void> => {
        copied = text
      }
    }
  })
  let actionEvent: Event | undefined
  const action: Action = {
    label: 'Copy link' as IntlString,
    action: async (_props: unknown, event: Event): Promise<void> => {
      actionEvent = event
      await Promise.resolve()
      await navigator.clipboard.writeText('message-link')
    }
  }
  const Menu = runtime.load(resolve(__dirname, '../components/Menu.svelte')).default as ComponentConstructor
  const component = new Menu({ target: document.body, props: { actions: [action] } })
  await runtime.tick()
  component.$on('close', () => {
    component.$destroy()
  })
  const click = new MouseEvent('click', { bubbles: true })
  document.querySelector('button.ap-menuItem')?.dispatchEvent(click)
  await Promise.resolve()
  await Promise.resolve()

  expect(actionEvent).toBe(click)
  expect(copied).toBe('message-link')
})
