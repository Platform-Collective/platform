/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { navigate } from '@hcengineering/ui'
import { tick } from 'svelte'
import NavLinkFixture from './fixtures/NavLinkFixture.svelte'

const { flush } = jest.requireActual<{ flush: () => void }>('svelte/internal')

jest.mock('@hcengineering/ui', () => ({
  location: {
    subscribe: (run: (location: { path: string[] }) => void) => {
      run({ path: ['workbench', 'test-workspace', 'inbox'] })
      return () => {}
    }
  },
  locationToUrl: (location: { path: string[] }) => location.path.join('/'),
  navigate: jest.fn()
}))

it('preserves the sidebar button and focus when its app becomes active', async () => {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const onActivate = jest.fn()
  const component = new NavLinkFixture({ target, props: { active: false, onActivate } })
  try {
    const button = target.querySelector('button')
    expect(button?.closest('a')?.getAttribute('href')).toBe('workbench/test-workspace/tracker')
    button?.focus()
    button?.click()
    expect(navigate).toHaveBeenCalledTimes(1)
    onActivate.mockClear()

    component.$set({ active: true })
    await tick()
    expect(target.querySelector('button')).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(button?.closest('a[href]')).toBeNull()

    button?.click()
    expect(onActivate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledTimes(1)

    component.$set({ active: false })
    await tick()
    expect(target.querySelector('button')).toBe(button)
    expect(button?.closest('a')?.getAttribute('href')).toBe('workbench/test-workspace/tracker')
  } finally {
    component.$destroy()
    target.remove()
  }
})

it('does not navigate when a disabled link becomes enabled during a click', () => {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const component = new NavLinkFixture({
    target,
    props: {
      active: true,
      onActivate: () => {
        component.$set({ active: false })
        // A trusted browser click lets Svelte flush between child and ancestor click listeners.
        flush()
      }
    }
  })
  try {
    jest.mocked(navigate).mockClear()
    const button = target.querySelector('button')
    button?.click()
    expect(button?.closest('a')?.hasAttribute('href')).toBe(true)
    expect(navigate).not.toHaveBeenCalled()
  } finally {
    component.$destroy()
    target.remove()
  }
})
