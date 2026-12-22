// SPDX-License-Identifier: EPL-2.0

import { type BrandingTheme, resolveBrandingTheme } from '@hcengineering/core'

/** @public */
export function normalizeBrandingThemes (value: unknown, _frontUrl: string): BrandingTheme[] {
  return (value ?? []) as BrandingTheme[]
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
      if (link?.isConnected === true && selectedId === theme.id && link.getAttribute('href') === theme.url) return

      const current = ++revision
      link?.remove()
      ownerDocument.getElementById('workspace-theme')?.remove()
      const next = ownerDocument.createElement('link')
      next.id = 'workspace-theme'
      next.rel = 'stylesheet'
      next.href = theme.url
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
