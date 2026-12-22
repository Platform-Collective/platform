/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface ComponentRuntime {
  evaluate: (source: string, filename: string) => Record<string, unknown>
  load: (filename: string) => Record<string, unknown>
  modules: Map<string, unknown>
}

interface ComponentOptions {
  target: HTMLElement
  props: Record<string, unknown>
}

type ComponentConstructor = new (options: ComponentOptions) => {
  $on: (event: string, callback: (event: CustomEvent) => void) => void
  $destroy: () => void
}

const { componentRuntime } = require('../../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => ComponentRuntime
}

const replacement = { _id: 'target-milestone', label: 'Target milestone' }

function mountPopup (milestones = [replacement]): {
  target: HTMLDivElement
  close: jest.Mock
  destroy: () => void
} {
  const { evaluate, load, modules } = componentRuntime()
  const passthrough = evaluate('<slot />', resolve(__dirname, 'TestScroller.svelte')).default
  const label = evaluate('<script>export let label;</script><span>{label}</span>', resolve(__dirname, 'TestLabel.svelte'))
    .default
  const presenter = evaluate(
    '<script>export let value;</script><span>{value?.label}</span>',
    resolve(__dirname, 'TestPresenter.svelte')
  )
  modules.set('@hcengineering/tracker', {})
  modules.set('@hcengineering/ui', { Icon: passthrough, Label: label, Scroller: passthrough })
  modules.set('../../../plugin', { default: { string: { NoMilestone: 'No Milestone', Replacement: 'Replacement' } } })
  modules.set('../../milestones/MilestonePresenter.svelte', presenter)

  const Popup = load(resolve(__dirname, 'MilestoneReplacementPopup.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  const popup = new Popup({ target, props: { milestones, selected: undefined } })
  const close = jest.fn()
  popup.$on('close', (event) => {
    close(event.detail)
  })
  return {
    target,
    close,
    destroy: () => {
      popup.$destroy()
    }
  }
}

it.each([
  ['No Milestone', null],
  ['Target milestone', 'target-milestone']
])('offers the %s choice', (label, selection) => {
  const { target, close, destroy } = mountPopup()
  try {
    const option = Array.from(target.querySelectorAll('button')).find((button) => button.textContent?.trim() === label)
    expect(option).toBeDefined()
    option?.click()
    expect(close).toHaveBeenCalledWith(selection)
  } finally {
    destroy()
  }
})
