/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import type { BrandingTheme } from '@hcengineering/core'
import { createWorkspaceTheme } from '../workspaceTheme'

const themes: BrandingTheme[] = [
  { id: 'contrast', name: 'High contrast', url: '/themes/contrast.css' },
  { id: 'compact', name: 'Compact', url: '/themes/compact.css' }
]

function managedLink (): HTMLLinkElement | null {
  return document.head.querySelector<HTMLLinkElement>('link#workspace-theme')
}

afterEach(() => {
  document.head.replaceChildren()
})

it('applies and replaces a configured stylesheet', () => {
  const controller = createWorkspaceTheme()
  controller.update(themes, 'contrast')
  expect(managedLink()?.getAttribute('href')).toBe('/themes/contrast.css')
  expect(managedLink()?.rel).toBe('stylesheet')

  controller.update(themes, 'compact')
  expect(document.head.querySelectorAll('link#workspace-theme')).toHaveLength(1)
  expect(managedLink()?.getAttribute('href')).toBe('/themes/compact.css')
  controller.dispose()
})

it('restores the default appearance for missing, unknown, or empty catalogs', () => {
  const controller = createWorkspaceTheme()
  controller.update(themes, 'contrast')
  controller.update(themes, 'removed')
  expect(managedLink()).toBeNull()

  controller.update(themes, 'compact')
  controller.update(undefined, 'compact')
  expect(managedLink()).toBeNull()

  controller.update(themes, 'contrast')
  controller.update(themes, undefined)
  expect(managedLink()).toBeNull()
  controller.dispose()
})

it('removes a stylesheet that fails to load and preserves other head links', () => {
  const favicon = document.createElement('link')
  favicon.rel = 'icon'
  document.head.appendChild(favicon)
  const controller = createWorkspaceTheme()
  controller.update(themes, 'contrast')
  managedLink()?.dispatchEvent(new Event('error'))
  expect(managedLink()).toBeNull()
  expect(document.head.contains(favicon)).toBe(true)
  controller.dispose()
})

it('ignores a stale failure after the selection changes', () => {
  const controller = createWorkspaceTheme()
  controller.update(themes, 'contrast')
  const stale = managedLink()
  controller.update(themes, 'compact')
  const current = managedLink()
  expect(current).not.toBe(stale)

  stale?.dispatchEvent(new Event('error'))
  expect(managedLink()).toBe(current)
  current?.dispatchEvent(new Event('error'))
  expect(managedLink()).toBeNull()
  controller.dispose()
})

it('cleans up only its own stylesheet on disposal', () => {
  const existing = document.createElement('link')
  existing.rel = 'stylesheet'
  existing.href = '/app.css'
  document.head.appendChild(existing)
  const controller = createWorkspaceTheme()
  controller.update(themes, 'contrast')
  controller.dispose()
  expect(managedLink()).toBeNull()
  expect(document.head.contains(existing)).toBe(true)
})
