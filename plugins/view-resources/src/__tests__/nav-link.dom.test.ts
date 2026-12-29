/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { navigate } from '@hcengineering/ui'
import { tick } from 'svelte'
import NavLinkFixture from './fixtures/NavLinkFixture.svelte'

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

it('cancels link navigation before the button can enable the link', async () => {
  const target = document.createElement('div')
  document.body.appendChild(target)
  let defaultPrevented: boolean | undefined
  const component = new NavLinkFixture({
    target,
    props: {
      active: true,
      onActivate: (event: MouseEvent) => {
        defaultPrevented = event.defaultPrevented
        component.$set({ active: false })
      }
    }
  })
  try {
    jest.mocked(navigate).mockClear()
    const button = target.querySelector('button')
    button?.click()
    expect(defaultPrevented).toBe(true)
    await tick()
    expect(button?.closest('a')?.hasAttribute('href')).toBe(true)
    expect(navigate).not.toHaveBeenCalled()
  } finally {
    component.$destroy()
    target.remove()
  }
})
