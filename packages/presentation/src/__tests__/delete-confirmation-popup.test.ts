/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { AccountRole } from '@hcengineering/core'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')
const popup = resolve(presentation, '../../../plugins/contact-resources/src/components/DeleteConfirmationPopup.svelte')

describe('DeleteConfirmationPopup with a descendant warning', () => {
  it.each([
    [AccountRole.Owner, true],
    [AccountRole.User, false]
  ])('honors deletion permission for role %s', async (role, allowed) => {
    const runtime = componentRuntime()
    const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
    const scroller = runtime.evaluate('<slot />', resolve(presentation, 'test-scroller.svelte'))
    const button = runtime.evaluate(
      '<script>export let label; export let disabled = false;</script>' +
        '<button type="button" {disabled} on:click>{label}</button>',
      resolve(presentation, 'test-button.svelte')
    )
    const label = runtime.evaluate(
      '<script>export let label; export let params = {};</script><span>{label} {params.subdocumentCount}</span>',
      resolve(presentation, 'test-label.svelte')
    )
    runtime.modules.set('@hcengineering/ui', {
      default: { string: { Ok: 'ok' } },
      Button: button.default,
      IconClose: {},
      IconBack: {},
      Label: label.default,
      Scroller: scroller.default,
      Status: stub.default,
      deviceOptionsStore: {
        subscribe: (run: (value: unknown) => void) => {
          run({ isMobile: false })
          return () => {}
        }
      },
      resizeObserver: () => ({}),
      getFocusManager: () => undefined
    })
    runtime.modules.set('@hcengineering/platform', jest.requireActual('@hcengineering/platform'))
    runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
    runtime.modules.set(presentation, { default: { string: { Create: 'create' } } })
    runtime.modules.set(resolve(presentation, 'components/icons/Forward.svelte'), stub)
    runtime.modules.set('@hcengineering/presentation', {
      Card: runtime.load(resolve(presentation, 'components/Card.svelte')).default,
      isAdminUser: () => false
    })
    runtime.modules.set('@hcengineering/core', {
      AccountRole,
      getCurrentAccount: () => ({ role }),
      uniqueNotEmpty: jest.requireActual('@hcengineering/core').uniqueNotEmpty
    })
    runtime.modules.set('@hcengineering/contact', { getCurrentEmployee: () => 'current-employee' })
    runtime.modules.set('@hcengineering/view-resources', { ObjectPresenter: stub.default })
    runtime.modules.set('@hcengineering/view-resources/src/plugin', {
      default: {
        string: {
          DeleteObject: 'delete',
          LabelYes: 'yes',
          LabelNo: 'no',
          DeletePopupNoPermissionTitle: 'no-permission',
          DeletePopupNoPermissionLabel: 'no-permission-message',
          DeletePopupCreatorLabel: 'creator'
        }
      }
    })
    runtime.modules.set(resolve(popup, '../..'), {
      getPersonRefsByPersonIdsCb: (_ids: string[], callback: (refs: Map<string, string>) => void) => {
        callback(new Map([['author', 'other-employee']]))
      },
      PersonRefPresenter: stub.default
    })
    const Popup = runtime.load(popup).default as ComponentConstructor
    const target = document.createElement('div')
    const deleteAction = jest.fn(async () => {})
    const component = new Popup({
      target,
      props: {
        object: { _id: 'document', _class: 'Document', createdBy: 'author' },
        confirmation: 'descendant-warning',
        confirmationParams: { subdocumentCount: 2 },
        deleteAction
      }
    })
    try {
      await runtime.tick()
      const primary = target.querySelector<HTMLButtonElement>('.antiCard-footer button:last-child')
      expect(primary?.textContent).toBe(allowed ? 'yes' : 'ok')
      expect(primary?.disabled).toBe(!allowed)
      const content = target.textContent ?? ''
      if (allowed) {
        expect(content).toContain('descendant-warning 2')
      } else {
        expect(content).toContain('no-permission-message')
        expect(content).not.toContain('descendant-warning')
      }
      primary?.click()
      if (!allowed) {
        target
          .querySelector('form')
          ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
      }
      await runtime.tick()
      expect(deleteAction).toHaveBeenCalledTimes(allowed ? 1 : 0)
    } finally {
      component.$destroy()
    }
  })
})
