// SPDX-License-Identifier: EPL-2.0
import type { Doc, Hierarchy } from '@hcengineering/core'
import { scopedDraftsStore } from '@hcengineering/presentation'
import { isEmptyMarkup } from '@hcengineering/text'
import { derived } from 'svelte/store'
import chunter from './plugin'

export interface ChatDraftTarget {
  key: string
  target: string
  thread: boolean
}

export const chatDraftsStore = derived(scopedDraftsStore, (drafts) => getChatDrafts(drafts))
export const chatDraftTargetsStore = derived(
  chatDraftsStore,
  (drafts) => new Set(drafts.filter((draft) => !draft.thread).map((draft) => draft.target))
)

export function isChatDraftObject (object: Pick<Doc, '_class'>, hierarchy: Hierarchy): boolean {
  return hierarchy.isDerived(object._class, chunter.class.ChunterSpace)
}

// Composer keys keep the target and message class inside each account and workspace scope.
export function getChatDrafts (drafts: Record<string, unknown>): ChatDraftTarget[] {
  const result: ChatDraftTarget[] = []
  for (const [key, value] of Object.entries(drafts)) {
    const match = /^(.*?)_chunter:class:(ChatMessage|ThreadMessage)$/.exec(key)
    if (match === null || match[1] === '' || value === null || typeof value !== 'object' || Array.isArray(value)) {
      continue
    }
    const draft = value as { message?: unknown, attachments?: unknown }
    if (!(typeof draft.attachments === 'number' && draft.attachments > 0) && !hasContent(draft.message)) continue
    result.push({ key, target: match[1], thread: match[2] === 'ThreadMessage' })
  }
  return result
}

function hasContent (markup: unknown): boolean {
  if (typeof markup !== 'string') return false
  try {
    return !isEmptyMarkup(markup)
  } catch {
    // A malformed local-storage entry must not break the navigator.
    return false
  }
}
