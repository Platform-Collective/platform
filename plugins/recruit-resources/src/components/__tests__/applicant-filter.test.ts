/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => {
  $destroy: () => void
  $on: (event: string, callback: () => void) => void
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../packages/ui/src/__test__/svelte-component'
)

test.each([
  { action: 'Dismiss', expectedMode: 'has-active', changes: 0 },
  { action: 'Select', expectedMode: 'no-active', changes: 1 }
])('ApplicantFilter handles $action and closes the popup', async ({ action, expectedMode, changes }) => {
  const { modules, evaluate, load, tick } = componentRuntime()
  const popup = evaluate(
    `<script>
      import { createEventDispatcher } from 'svelte'
      export let value
      const dispatch = createEventDispatcher()
    </script>
    <button on:click={() => dispatch('close')}>Dismiss</button>
    {#each value as mode}
      <button on:click={() => dispatch('close', mode.id)}>{mode.label}</button>
    {/each}`,
    resolve(__dirname, 'test-select-popup.svelte')
  ).default
  modules.set('@hcengineering/ui', { SelectPopup: popup })
  modules.set('@hcengineering/view', { default: { class: { FilterMode: 'filter-mode' } } })
  modules.set('@hcengineering/view-resources', { FilterQuery: { remove: jest.fn() } })
  modules.set('@hcengineering/presentation', {
    getClient: () => ({ findAll: async () => [{ _id: 'no-active', label: 'Select' }] })
  })
  modules.set(resolve(__dirname, '../../plugin'), {
    default: { filter: { HasActive: 'has-active', NoActive: 'no-active', None: 'none' } }
  })

  const ApplicantFilter = load(resolve(__dirname, '../ApplicantFilter.svelte')).default as ComponentConstructor
  const filter = { mode: 'has-active' }
  const onChange = jest.fn()
  const onClose = jest.fn()
  const target = document.createElement('div')
  const component = new ApplicantFilter({ target, props: { filter, onChange } })
  try {
    component.$on('close', onClose)
    await tick()
    const button = Array.from(target.querySelectorAll('button')).find((it) => it.textContent === action)
    if (button === undefined) throw new Error(`Missing popup button: ${action}`)
    button.click()

    expect(filter.mode).toBe(expectedMode)
    expect(onChange).toHaveBeenCalledTimes(changes)
    expect(onClose).toHaveBeenCalledTimes(1)
  } finally {
    component.$destroy()
  }
})
