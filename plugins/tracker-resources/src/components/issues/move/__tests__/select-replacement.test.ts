/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { besideTest, componentRuntime, type ComponentConstructor } from '../../../../__tests__/component-fixture'

const targetProject = { _id: 'target-project' }
const issues = [{ _id: 'issue', space: 'source-project', component: 'source-component', milestone: 'source-milestone' }]
const components = [{ _id: 'source-component', space: 'source-project', label: 'Source component' }]
const milestones = [{ _id: 'source-milestone', space: 'source-project', label: 'Source milestone' }]

function mountSelectReplacement (props: Record<string, unknown> = {}): {
  target: HTMLDivElement
  destroy: () => void
} {
  const { evaluate, load, modules } = componentRuntime()
  const passthrough = evaluate('<slot />', besideTest('TestScroller.svelte')).default
  const label = evaluate(
    '<script>export let label;</script><span>{label}</span>',
    besideTest('TestLabel.svelte')
  ).default
  const button = evaluate(
    '<button class="replacement-choice"><slot name="content" /></button>',
    besideTest('TestButton.svelte')
  ).default
  const presenter = evaluate(
    '<script>export let value;</script><span>{value?.label}</span>',
    besideTest('TestPresenter.svelte')
  )
  const refPresenter = evaluate(
    "<script>export let value;</script><span>{value ?? 'No component'}</span>",
    besideTest('TestRefPresenter.svelte')
  )
  const grid = evaluate('<div><slot /></div>', besideTest('TestGrid.svelte')).default
  modules.set('@hcengineering/core', {})
  modules.set('@hcengineering/tracker', {})
  modules.set('@hcengineering/ui', {
    default: { string: { NotSelected: 'Not selected' } },
    Button: button,
    Grid: grid,
    IconArrowRight: passthrough,
    Label: label,
    eventToHTMLElement: jest.fn(),
    showPopup: jest.fn()
  })
  modules.set('../../../plugin', { default: { string: {} } })
  modules.set('../../components/ComponentPresenter.svelte', presenter)
  modules.set('../../components/ComponentRefPresenter.svelte', refPresenter)
  modules.set('../../milestones/MilestonePresenter.svelte', presenter)
  modules.set('./ComponentReplacementPopup.svelte', passthrough)
  modules.set('./MilestoneReplacementPopup.svelte', passthrough)

  const SelectReplacement = load(besideTest('../SelectReplacement.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  const component = new SelectReplacement({
    target,
    props: {
      targetProject,
      issues,
      components,
      milestones,
      componentToUpdate: {},
      milestoneToUpdate: {},
      ...props
    }
  })
  return {
    target,
    destroy: () => {
      component.$destroy()
    }
  }
}

function choiceLabels (target: HTMLElement): string[] {
  return Array.from(target.querySelectorAll('.replacement-choice')).map((button) => button.textContent?.trim())
}

it('renders component and milestone replacement choices', () => {
  const { target, destroy } = mountSelectReplacement()
  try {
    expect(choiceLabels(target)).toEqual(['No component', 'Not selected'])
  } finally {
    destroy()
  }
})

it('keeps the milestone choice visible when component choices are disabled', () => {
  const { target, destroy } = mountSelectReplacement({ showComponents: false })
  try {
    expect(choiceLabels(target)).toEqual(['Not selected'])
  } finally {
    destroy()
  }
})

it('renders a milestone choice for duplicate target labels', () => {
  const { target, destroy } = mountSelectReplacement({
    issues: issues.map((issue) => ({ ...issue, component: null })),
    milestones: [
      ...milestones,
      { _id: 'target-milestone', space: targetProject._id, label: milestones[0].label },
      { _id: 'duplicate-milestone', space: targetProject._id, label: milestones[0].label }
    ]
  })
  try {
    expect(choiceLabels(target)).toEqual(['Not selected'])
  } finally {
    destroy()
  }
})

it.each([true, false])('ignores a component that no longer exists (component choices shown: %s)', (showComponents) => {
  const render = (): string[] => {
    const { target, destroy } = mountSelectReplacement({
      showComponents,
      components: [{ _id: 'target-component', space: targetProject._id, label: 'Target component' }]
    })
    try {
      return choiceLabels(target)
    } finally {
      destroy()
    }
  }
  expect(render).not.toThrow()
  expect(render()).toEqual(['Not selected'])
})
