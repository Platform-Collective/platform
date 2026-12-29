/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import actionRequest from '@hcengineering/action-request'
import core, { type Doc, type Ref } from '@hcengineering/core'
import tracker from '@hcengineering/tracker'
import type * as ui from '@hcengineering/ui'
import { closeTooltip, deviceOptionsStore, tooltipstore } from '@hcengineering/ui'
import { get, type Writable } from 'svelte/store'
import { tick } from 'svelte'
import type * as svelteStore from 'svelte/store'

import ActionRequestInput from '../components/ActionRequestInput.svelte'
import Frame from './PopupFrame.svelte'
import LabelStub from './LabelStub.svelte'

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
  get Toggle () {
    return jest.requireActual<{ default: typeof ui.Toggle }>('../../../../packages/ui/src/components/Toggle.svelte')
      .default
  },
  get DatePresenter () {
    return Frame
  },
  get IconInfo () {
    return Frame
  },
  get Label () {
    return LabelStub
  }
}))

const compact = deviceOptionsStore as unknown as Writable<{ minWidth: boolean }>

function mount (): { target: HTMLElement, destroy: () => void } {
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
    props: { object, content: '', onMessageCreated: () => () => {} }
  })
  return {
    target,
    destroy: () => {
      input.$destroy()
      target.remove()
    }
  }
}

describe('response required explanation', () => {
  afterEach(() => {
    compact.set({ minWidth: false })
  })

  it('adds no extra control on desktop, where the tooltip explains the switch', () => {
    compact.set({ minWidth: false })
    const { target, destroy } = mount()
    try {
      expect(target.querySelector('input[type="checkbox"]')).not.toBeNull()
      expect(target.querySelector('button')).toBeNull()
    } finally {
      destroy()
    }
  })

  it('leaves the explanation to the info button on phones, where a tap would keep the tooltip open', () => {
    jest.useFakeTimers()
    compact.set({ minWidth: true })
    const { target, destroy } = mount()
    try {
      const toggle = target.querySelector('input[type="checkbox"]')!.closest('label')!
      toggle.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
      jest.runOnlyPendingTimers()
      expect(get(tooltipstore).label).toBeUndefined()
    } finally {
      closeTooltip()
      destroy()
      jest.useRealTimers()
    }
  })

  it('offers a named info button on phones that opens and closes the explanation', async () => {
    compact.set({ minWidth: true })
    const { target, destroy } = mount()
    try {
      const button = target.querySelector('button')!
      expect(button.textContent).toContain(actionRequest.string.ResponseRequiredInfo)
      expect(button.getAttribute('aria-expanded')).toBe('false')
      expect(target.querySelector('[role="note"]')).toBeNull()

      button.click()
      await tick()
      expect(button.getAttribute('aria-expanded')).toBe('true')
      const note = target.querySelector('[role="note"]')!
      expect(note.id).toBe(button.getAttribute('aria-controls'))
      expect(note.textContent).toContain(actionRequest.string.ResponseRequiredTooltip)

      button.click()
      await tick()
      expect(button.getAttribute('aria-expanded')).toBe('false')
      expect(target.querySelector('[role="note"]')).toBeNull()
    } finally {
      destroy()
    }
  })
})
