/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import actionRequest from '@hcengineering/action-request'
import core, { type Doc, type Ref } from '@hcengineering/core'
import tracker from '@hcengineering/tracker'
import type * as ui from '@hcengineering/ui'
import { closeTooltip, tooltipstore } from '@hcengineering/ui'
import { get } from 'svelte/store'
import type * as svelteStore from 'svelte/store'

import ActionRequestInput from '../components/ActionRequestInput.svelte'
import Frame from './PopupFrame.svelte'

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({ getHierarchy: () => ({ isDerived: (actual: string, parent: string) => actual === parent }) })
}))
jest.mock('../errors', () => ({ showActionRequestError: jest.fn() }))
jest.mock('../utils', () => ({ getCurrentPersonRef: async () => undefined }))
jest.mock('@hcengineering/ui', () => ({
  ...jest.requireActual<Pick<typeof ui, 'tooltip' | 'tooltipstore' | 'closeTooltip'>>(
    '../../../../packages/ui/src/tooltips'
  ),
  deviceOptionsStore: jest.requireActual<typeof svelteStore>('svelte/store').writable({ minWidth: false }),
  get IconInfo () {
    return Frame
  },
  get Toggle () {
    return jest.requireActual<{ default: typeof ui.Toggle }>('../../../../packages/ui/src/components/Toggle.svelte')
      .default
  },
  get DatePresenter () {
    return Frame
  },
  get Label () {
    return Frame
  }
}))

it('shows the response request help from both the text label and the switch', () => {
  jest.useFakeTimers()
  const target = document.createElement('div')
  document.body.append(target)
  const object: Doc = {
    _id: 'issue' as Ref<Doc>,
    _class: tracker.class.Issue,
    space: core.space.Model,
    modifiedOn: 1,
    modifiedBy: core.account.System
  }
  const input = new ActionRequestInput({
    target,
    props: {
      object,
      content: '',
      onMessageCreated: () => () => {}
    }
  })

  try {
    const checkbox = target.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    const label = document.getElementById(checkbox.getAttribute('aria-labelledby')!)!
    const toggle = checkbox.closest('label')!
    for (const trigger of [label, toggle]) {
      trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
      jest.runOnlyPendingTimers()
      const help = get(tooltipstore)
      expect(help.element).toBe(label.parentElement)
      expect(help.label).toBe(actionRequest.string.ResponseRequiredTooltip)
      closeTooltip()
    }
  } finally {
    input.$destroy()
    target.remove()
    jest.useRealTimers()
  }
})
