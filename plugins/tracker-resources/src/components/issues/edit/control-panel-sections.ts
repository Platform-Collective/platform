// SPDX-License-Identifier: EPL-2.0

import { getCurrentAccount, type Class, type Client, type Doc, type Ref } from '@hcengineering/core'
import { findAttributeEditor, type KeyedAttribute } from '@hcengineering/presentation'

/** Minimal Storage subset so the helpers can be tested without a browser. */
export type SectionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function filterRenderableAttributes (
  client: Client,
  _class: Ref<Class<Doc>>,
  keys: KeyedAttribute[]
): KeyedAttribute[] {
  return keys.filter((key) => findAttributeEditor(client, _class, key) !== undefined)
}

export function panelSectionStorageKey (section: string): string {
  return `tracker.issuePanel.section.${getCurrentAccount().uuid}.${section}.collapsed`
}

function browserStorage (): SectionStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** Collapse state is remembered per user; it falls back to expanded when storage is unavailable. */
export function isPanelSectionCollapsed (
  section: string,
  storage: SectionStorage | undefined = browserStorage()
): boolean {
  try {
    return storage?.getItem(panelSectionStorageKey(section)) === '1'
  } catch {
    return false
  }
}

export function setPanelSectionCollapsed (
  section: string,
  collapsed: boolean,
  storage: SectionStorage | undefined = browserStorage()
): void {
  try {
    if (collapsed) storage?.setItem(panelSectionStorageKey(section), '1')
    else storage?.removeItem(panelSectionStorageKey(section))
  } catch {
    // Storage blocked (private mode, quota): the section still toggles for this view.
  }
}
