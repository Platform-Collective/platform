// SPDX-License-Identifier: EPL-2.0

import { getMetadata, getResource, type IntlString, translate } from '@hcengineering/platform'
import uiPlugin, {
  addNotification,
  languageStore,
  type Location,
  NotificationSeverity,
  parseLocation
} from '@hcengineering/ui'
import { get } from 'svelte/store'
import { hasResource } from './configuration'
import { isNewTabClick } from './linkClick'
import presentation from './plugin'

export function getInternalLocation (link: string): Location | undefined {
  try {
    const url = new URL(link)
    const frontUrl = getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin
    if (url.origin === frontUrl) {
      const loc = parseLocation(url)
      const routes = getMetadata(uiPlugin.metadata.Routes)
      const app = routes?.get(loc.path[0])

      if (app !== undefined) {
        return loc
      }
    }
  } catch {}
  return undefined
}

export async function showTabNotification (
  label: IntlString,
  subTitle: string = '',
  severity: NotificationSeverity = NotificationSeverity.Success
): Promise<void> {
  const title = await translate(label, {}, get(languageStore))
  addNotification(title, subTitle, undefined as any, undefined, severity)
}

export async function handleNewTabClick (
  e: MouseEvent,
  options: { href: string | undefined, disabled: boolean, onClick?: (event: MouseEvent) => void }
): Promise<void> {
  // A child/editor handler or a custom onClick owns navigation in these cases.
  if (e.defaultPrevented || options.disabled || options.onClick !== undefined || options.href === undefined) return
  if (!isNewTabClick(e)) return
  const resource = getMetadata(presentation.metadata.OpenInNewTab)
  if (resource === undefined || hasResource(resource) !== true) return
  const loc = getInternalLocation(options.href)
  if (loc === undefined) return
  // Plugin configuration is not a session capability. Policy belongs to the tab provider.
  const canOpen = getMetadata(presentation.metadata.CanOpenInNewTab)
  if (canOpen?.(loc) !== true) return

  // Cancel synchronously, before resource loading can yield to the browser.
  e.preventDefault()
  e.stopPropagation()
  try {
    const openInNewTab = await getResource(resource)
    // The original shell must still own this operation after resource loading.
    if (
      getMetadata(presentation.metadata.OpenInNewTab) !== resource ||
      getMetadata(presentation.metadata.CanOpenInNewTab) !== canOpen ||
      !canOpen(loc)
    ) {
      await showTabNotification(presentation.string.FailedToOpenTab, '', NotificationSeverity.Error)
      return
    }
    const opened = await openInNewTab(loc)
    await showTabNotification(
      opened ? presentation.string.TabOpened : presentation.string.FailedToOpenTab,
      '',
      opened ? NotificationSeverity.Success : NotificationSeverity.Error
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await showTabNotification(presentation.string.FailedToOpenTab, message, NotificationSeverity.Error)
    throw err
  }
}
