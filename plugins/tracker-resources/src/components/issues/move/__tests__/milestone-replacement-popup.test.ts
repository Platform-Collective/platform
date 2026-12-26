/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { besideTest, componentRuntime, type ComponentConstructor } from '../../../../__tests__/component-fixture'

const replacement = { _id: 'target-milestone', label: 'Target milestone' }

function mountPopup (milestones = [replacement]): {
  target: HTMLDivElement
  close: jest.Mock
  destroy: () => void
} {
  const { evaluate, load, modules } = componentRuntime()
  const passthrough = evaluate('<slot />', besideTest('TestScroller.svelte')).default
  const label = evaluate(
    '<script>export let label;</script><span>{label}</span>',
    besideTest('TestLabel.svelte')
  ).default
  const presenter = evaluate(
    '<script>export let value;</script><span>{value?.label}</span>',
    besideTest('TestPresenter.svelte')
  )
  modules.set('@hcengineering/tracker', {})
  modules.set('@hcengineering/ui', { Icon: passthrough, Label: label, Scroller: passthrough })
  modules.set('../../../plugin', { default: { string: { NoMilestone: 'No Milestone', Replacement: 'Replacement' } } })
  modules.set('../../milestones/MilestonePresenter.svelte', presenter)

  const Popup = load(besideTest('../MilestoneReplacementPopup.svelte')).default as ComponentConstructor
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
