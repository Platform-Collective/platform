/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import type { BrandingTheme } from '@hcengineering/core'
import { createWorkspaceTheme, normalizeBrandingThemes } from '../workspaceTheme'

const themes: BrandingTheme[] = [
  { id: 'contrast', label: 'High contrast', href: '/themes/contrast.css' },
  { id: 'compact', label: 'Compact', href: '/themes/compact.css' }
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

it('resolves a relative stylesheet at the front origin from a deep web route', () => {
  const page = window.location.href
  window.history.replaceState(null, '', '/workbench/example/tracker/issues')
  const theme = { id: 'compact', label: 'Compact', href: 'themes/compact.css', url: 'themes/compact.css' }
  const controller = createWorkspaceTheme()
  try {
    controller.update(normalizeBrandingThemes([theme], window.location.origin), theme.id)
    expect(managedLink()?.href).toBe(window.location.origin + '/themes/compact.css')
  } finally {
    controller.dispose()
    window.history.replaceState(null, '', page)
  }
})

it('uses the configured front for stylesheet links in a file-based desktop document', () => {
  const desktop = document.implementation.createHTMLDocument('Desktop')
  const base = desktop.createElement('base')
  base.href = 'file:///desktop/renderer/index.html'
  desktop.head.appendChild(base)

  const theme = { id: 'contrast', label: 'Contrast', href: '/themes/contrast.css', url: '/themes/contrast.css' }
  const controller = createWorkspaceTheme(desktop)
  controller.update(normalizeBrandingThemes([theme], 'https://app.example.test:8443/path'), theme.id)
  expect(desktop.querySelector<HTMLLinkElement>('#workspace-theme')?.href).toBe(
    'https://app.example.test:8443/themes/contrast.css'
  )
  controller.dispose()
})

it('keeps the first valid entry for an ID and drops malformed entries individually', () => {
  const catalog = [
    null,
    'bad',
    { id: 'contrast', label: '', href: '/themes/empty.css' },
    { id: ' contrast ', label: ' High contrast ', href: ' /themes/contrast.css ' },
    { id: 'contrast', label: 'Duplicate', href: '/themes/duplicate.css' },
    { id: 'has spaces', label: 'Bad ID', href: '/themes/example.css' },
    { id: 'long-label', label: 'a'.repeat(101), href: '/themes/example.css' },
    { id: 'non-http', label: 'Wrong scheme', href: 'file:///themes/example.css' },
    { id: 'broken-url', label: 'Bad URL', href: 'https://[' },
    { id: 'legacy', name: 'Other format', url: '/themes/legacy.css' },
    { id: 'compact', label: 'Compact', href: 'https://static.example.test/compact.css' }
  ]
  expect(normalizeBrandingThemes(catalog, 'https://app.example.test')).toEqual([
    { id: 'contrast', label: 'High contrast', href: 'https://app.example.test/themes/contrast.css' },
    { id: 'compact', label: 'Compact', href: 'https://static.example.test/compact.css' }
  ])
})

it('hides a non-array catalog and limits the catalog to 50 valid entries', () => {
  const front = 'https://app.example.test'
  expect(normalizeBrandingThemes({ id: 'compact', label: 'Compact', href: 'themes/compact.css' }, front)).toEqual([])
  const catalog = Array.from({ length: 51 }, (_, index) => ({
    id: 'theme-' + index,
    label: 'Theme ' + index,
    href: '/themes/' + index + '.css'
  }))
  const normalized = normalizeBrandingThemes([null, ...catalog], front)
  expect(normalized).toHaveLength(50)
  expect(normalized[49].id).toBe('theme-49')
})
