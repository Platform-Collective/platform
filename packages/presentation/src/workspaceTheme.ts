// SPDX-License-Identifier: EPL-2.0

import { type BrandingTheme, resolveBrandingTheme } from '@hcengineering/core'

const THEME_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/
const MAX_THEME_LABEL_LENGTH = 100
const MAX_THEMES = 50

function trimmed (value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const result = value.trim()
  return result.length > 0 ? result : undefined
}

function normalizeStylesheetUrl (href: string, frontUrl: string): string | undefined {
  try {
    const origin = new URL(frontUrl).origin
    const url = new URL(href, `${origin}/`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

/**
 * Validate the operator catalog and resolve stylesheet URLs against the front origin.
 * Invalid entries are skipped and the first valid entry for each ID wins.
 * @public
 */
export function normalizeBrandingThemes (value: unknown, frontUrl: string): BrandingTheme[] {
  if (!Array.isArray(value)) return []
  const result: BrandingTheme[] = []
  for (const entry of value) {
    if (result.length >= MAX_THEMES) break
    if (entry === null || typeof entry !== 'object') continue

    const raw = entry as Record<string, unknown>
    const id = trimmed(raw.id)
    const label = trimmed(raw.label)
    const rawHref = trimmed(raw.href)
    if (id === undefined || label === undefined || rawHref === undefined) continue
    const href = normalizeStylesheetUrl(rawHref, frontUrl)
    if (!THEME_ID_PATTERN.test(id) || label.length > MAX_THEME_LABEL_LENGTH || href === undefined) continue
    if (result.some((theme) => theme.id === id)) continue
    result.push({ id, label, href })
  }
  return result
}

export interface WorkspaceThemeController {
  update: (themes: BrandingTheme[] | undefined, selected: string | null | undefined) => void
  dispose: () => void
}

export function createWorkspaceTheme (ownerDocument: Document = document): WorkspaceThemeController {
  let revision = 0
  let selectedId: string | undefined
  let link: HTMLLinkElement | undefined

  function remove (): void {
    revision++
    link?.remove()
    link = undefined
    selectedId = undefined
  }

  return {
    update (themes, selected) {
      const theme = resolveBrandingTheme(themes, selected)
      if (theme === undefined) {
        remove()
        return
      }
      if (link?.isConnected === true && selectedId === theme.id && link.getAttribute('href') === theme.href) return

      const current = ++revision
      link?.remove()
      ownerDocument.getElementById('workspace-theme')?.remove()
      const next = ownerDocument.createElement('link')
      next.id = 'workspace-theme'
      next.rel = 'stylesheet'
      next.href = theme.href
      next.addEventListener(
        'error',
        () => {
          if (current !== revision) return
          next.remove()
          if (link === next) {
            link = undefined
            selectedId = undefined
          }
        },
        { once: true }
      )
      link = next
      selectedId = theme.id
      ownerDocument.head.appendChild(next)
    },
    dispose: remove
  }
}
