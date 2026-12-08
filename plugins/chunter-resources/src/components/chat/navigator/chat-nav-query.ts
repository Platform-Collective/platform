// SPDX-License-Identifier: EPL-2.0

import core from '@hcengineering/core'
import type { Doc, DocumentQuery, FindOptions, Ref } from '@hcengineering/core'
import type { DocNotifyContext } from '@hcengineering/notification'

/** Builds the object query and display options for a chat sidebar section. */
export function getChatNavQuery (
  ids: Ref<Doc>[],
  isSpace: boolean,
  limit: number
): { query: DocumentQuery<Doc>, options: FindOptions<Doc> } {
  return {
    query: {
      _id: { $in: ids },
      ...(isSpace ? { space: core.space.Space, archived: false } : {})
    },
    options: { total: true, ...(limit !== -1 ? { limit } : {}) }
  }
}

export type ChatNavContext = Pick<DocNotifyContext, 'objectId' | 'lastUpdateTimestamp' | 'lastViewedTimestamp'>

export interface ChatNavQuery {
  query: DocumentQuery<Doc>
  options: FindOptions<Doc>
}

/**
 * Builds the queries for a chat sidebar section.
 *
 * Documents with unread activity are loaded without a limit so they can never stay behind "Show more".
 * The limit applies only to the remaining documents, so contexts without a loadable document
 * do not take up places. The caller merges the results and adds up the totals.
 */
export function getChatNavQueries (contexts: ChatNavContext[], isSpace: boolean, limit: number): ChatNavQuery[] {
  if (limit === -1) {
    return [
      getChatNavQuery(
        contexts.map(({ objectId }) => objectId),
        isSpace,
        limit
      )
    ]
  }

  const unreadIds: Ref<Doc>[] = []
  const readIds: Ref<Doc>[] = []
  for (const { objectId, lastUpdateTimestamp, lastViewedTimestamp } of contexts) {
    if ((lastUpdateTimestamp ?? 0) > (lastViewedTimestamp ?? 0)) {
      unreadIds.push(objectId)
    } else {
      readIds.push(objectId)
    }
  }

  const queries: ChatNavQuery[] = []
  if (unreadIds.length > 0) {
    queries.push(getChatNavQuery(unreadIds, isSpace, -1))
  }
  if (readIds.length > 0 || queries.length === 0) {
    queries.push(getChatNavQuery(readIds, isSpace, limit))
  }
  return queries
}
