// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DisplayActivityMessage } from '@hcengineering/activity'
import { type FindOptions, type Ref, SortingOrder, type Space } from '@hcengineering/core'
import type { LiveQuery } from '@hcengineering/presentation'
import { getContext, setContext } from 'svelte'
import { readable, writable, type Readable } from 'svelte/store'

const repliesContext = 'activity-replies-controller'

export type ActivityRepliesByMessage = Map<Ref<ActivityMessage>, DisplayActivityMessage[]>

export interface ActivityRepliesController {
  replies: Readable<ActivityRepliesByMessage>
  request: (id: Ref<ActivityMessage>) => void
  release: (id: Ref<ActivityMessage>) => void
  unsubscribe: () => void
}

export function getActivityRepliesQueryOptions (): FindOptions<ActivityMessage> {
  return {
    sort: { createdOn: SortingOrder.Descending },
    lookup: { _id: { reactions: activity.class.Reaction } },
    showArchived: true
  }
}

export function getActivityRepliesPreview (
  replies: DisplayActivityMessage[],
  total: number,
  showAll: boolean
): { replies: DisplayActivityMessage[], remaining: number } {
  const visible = showAll ? replies : replies.slice(0, 3)

  return {
    replies: [...visible].reverse(),
    remaining: Math.max(0, total - visible.length)
  }
}

export function createActivityRepliesController (query: LiveQuery, space: Ref<Space>): ActivityRepliesController {
  const requested = new Set<Ref<ActivityMessage>>()
  const { subscribe, set } = writable<ActivityRepliesByMessage>(new Map())
  let requestedKey = '[]'
  let closed = false

  function refresh (): void {
    const ids = Array.from(requested).sort()
    const key = JSON.stringify(ids)
    if (key === requestedKey) return
    requestedKey = key

    if (ids.length === 0) {
      query.unsubscribe()
      set(new Map())
      return
    }

    query.query(
      activity.class.ActivityMessage,
      { attachedTo: { $in: ids }, space, collection: 'replies' },
      (result: DisplayActivityMessage[]): void => {
        const grouped: ActivityRepliesByMessage = new Map()
        for (const reply of result) {
          const parent = reply.attachedTo as Ref<ActivityMessage>
          const replies = grouped.get(parent) ?? []
          replies.push(reply)
          grouped.set(parent, replies)
        }
        set(grouped)
      },
      getActivityRepliesQueryOptions()
    )
  }

  return {
    replies: { subscribe },
    request: (id) => {
      if (closed) return
      requested.add(id)
      refresh()
    },
    release: (id) => {
      if (closed) return
      requested.delete(id)
      refresh()
    },
    unsubscribe: () => {
      closed = true
      query.unsubscribe()
      set(new Map())
    }
  }
}

export function setActivityRepliesController (controller: ActivityRepliesController): void {
  setContext(repliesContext, controller)
}

export function getActivityRepliesController (): ActivityRepliesController | undefined {
  return getContext<ActivityRepliesController | undefined>(repliesContext)
}

export const emptyActivityReplies = readable<ActivityRepliesByMessage>(new Map())
