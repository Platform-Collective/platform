/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { writable } from 'svelte/store'

interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
}

type ComponentConstructor = new (options: {
  target: HTMLElement
  props?: Record<string, unknown>
}) => MountedComponent

const { componentRuntime } = require('../../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    modules: Map<string, unknown>
    load: (filename: string) => Record<string, unknown>
  }
}

interface BarClick {
  target: { kind: 'issue', doc: { _id: string } }
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}

describe('phone Gantt bar interaction', () => {
  let component: MountedComponent | undefined
  let target: HTMLElement | undefined

  afterEach(() => {
    component?.$destroy()
    target?.remove()
  })

  function mount (): { barClick: jest.Mock, barMouseDown: jest.Mock } {
    const { modules, load } = componentRuntime()
    modules.set('@hcengineering/gantt', {
      activeDragTargetId: () => undefined,
      classifyPointer: () => 'block',
      LONG_PRESS_MS: 300,
      MOVE_THRESHOLD_PX: 10
    })
    modules.set('@hcengineering/ui', {
      getPlatformColor: () => '#000000',
      themeStore: writable({ dark: false })
    })
    modules.set(resolve(__dirname, '../GanttConnectorDot.svelte'), { default: {} })
    modules.set(resolve(__dirname, '../lib/bar-labels'), { resolveBarLabel: () => '' })
    modules.set(resolve(__dirname, '../lib/bar-colors'), {
      resolveBarColors: () => ({ fill: '#000000', border: '#000000', text: '#ffffff' })
    })
    modules.set(resolve(__dirname, '../lib/bar-overlays'), { isPastDue: () => false, isBlocked: () => false })
    modules.set(resolve(__dirname, '../lib/progress-fraction'), { progressFraction: () => 0 })
    const Bar = load(resolve(__dirname, '../GanttBar.svelte')).default as ComponentConstructor
    const issue = { _id: 'issue-1', title: 'KG-1', startDate: 0, dueDate: 86_400_000 }
    target = document.body.appendChild(document.createElement('div'))
    component = new Bar({
      target,
      props: {
        issue,
        row: { y: 0, height: 40 },
        timeScale: { toX: (date: number) => date / 86_400_000, pxPerDay: 1 },
        dragTarget: { kind: 'issue', doc: issue },
        editable: false,
        dateMutable: false,
        layoutMode: 'phone'
      }
    })
    const barClick = jest.fn()
    const barMouseDown = jest.fn()
    component.$on('barClick', barClick)
    component.$on('barMouseDown', barMouseDown)
    return { barClick, barMouseDown }
  }

  it('opens click handling for a read-only bar without enabling dragging', () => {
    const { barClick, barMouseDown } = mount()
    const bar = target?.querySelector('.bar')
    if (bar === null || bar === undefined) throw new Error('Gantt bar not rendered')

    bar.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    bar.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }))

    expect(barMouseDown).not.toHaveBeenCalled()
    expect(barClick).toHaveBeenCalledTimes(1)
    const event = barClick.mock.calls[0][0] as CustomEvent<BarClick>
    expect(event.detail.target.doc._id).toBe('issue-1')
  })
})
