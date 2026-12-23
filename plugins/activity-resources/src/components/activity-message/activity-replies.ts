// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DisplayActivityMessage } from '@hcengineering/activity'
import { type Doc, type FindOptions, type Ref, SortingOrder, type Space } from '@hcengineering/core'
import type { LiveQuery } from '@hcengineering/presentation'
import { getContext, setContext } from 'svelte'
import { readable, writable, type Readable } from 'svelte/store'

const repliesContext = 'activity-replies-controller'
const replyPreviewSize = 3
const dedicatedPreviewThreshold = 20

export type ActivityRepliesByMessage = Map<Ref<ActivityMessage>, DisplayActivityMessage[]>

export interface ActivityRepliesController {
  replies: Readable<ActivityRepliesByMessage>
  request: (message: ActivityMessage) => void
  expand: (message: ActivityMessage) => void
  release: (id: Ref<ActivityMessage>) => void
  unsubscribe: () => void
}

interface ReplyBatch {
  ids: Array<Ref<ActivityMessage>>
  query: LiveQuery
  space: Ref<Space>
  dedicated: boolean
  expanded: boolean
  active: boolean
}

export function getActivityRepliesQueryOptions (limit?: number): FindOptions<ActivityMessage> {
  return {
    sort: { createdOn: SortingOrder.Descending },
    lookup: { _id: { reactions: activity.class.Reaction } },
    showArchived: true,
    ...(limit !== undefined ? { limit } : {})
  }
}

export function getActivityRepliesPreview (
  replies: DisplayActivityMessage[],
  total: number,
  showAll: boolean
): { replies: DisplayActivityMessage[], remaining: number } {
  const visible = showAll ? replies : replies.slice(0, replyPreviewSize)

  return {
    replies: [...visible].reverse(),
    remaining: Math.max(0, total - visible.length)
  }
}

export function createActivityRepliesController (createQuery: () => LiveQuery): ActivityRepliesController {
  const requested = new Map<Ref<ActivityMessage>, ActivityMessage>()
  const assignments = new Map<Ref<ActivityMessage>, ReplyBatch>()
  const batches = new Set<ReplyBatch>()
  const pending = new Map<Ref<Space>, Map<Ref<ActivityMessage>, ActivityMessage>>()
  const results: ActivityRepliesByMessage = new Map()
  const { subscribe, set } = writable<ActivityRepliesByMessage>(new Map())
  let currentObject: Ref<Doc> | undefined
  let scheduled = false
  let closed = false

  function update (batch: ReplyBatch, result: DisplayActivityMessage[]): void {
    if (closed || !batch.active || !batches.has(batch)) return

    for (const id of batch.ids) {
      if (assignments.get(id) === batch) {
        results.delete(id)
      }
    }
    for (const reply of result) {
      const parent = reply.attachedTo as Ref<ActivityMessage>
      if (assignments.get(parent) !== batch) continue
      const replies = results.get(parent) ?? []
      replies.push(reply)
      results.set(parent, replies)
    }
    set(new Map(results))
  }

  function load (batch: ReplyBatch): void {
    batch.query.query(
      activity.class.ActivityMessage,
      { attachedTo: { $in: batch.ids }, space: batch.space, collection: 'replies' },
      (result: DisplayActivityMessage[]): void => {
        update(batch, result)
      },
      getActivityRepliesQueryOptions(batch.dedicated && !batch.expanded ? replyPreviewSize : undefined)
    )
  }

  function createBatch (messages: ActivityMessage[], dedicated: boolean = false): void {
    const sorted = [...messages].sort((a, b) => a._id.localeCompare(b._id))
    const batch: ReplyBatch = {
      ids: sorted.map((message) => message._id),
      query: createQuery(),
      space: sorted[0].space,
      dedicated,
      expanded: false,
      active: true
    }
    batches.add(batch)
    for (const message of sorted) {
      assignments.set(message._id, batch)
    }
    load(batch)
  }

  function flush (): void {
    scheduled = false
    if (closed) return

    const groups = Array.from(pending.values())
    pending.clear()
    for (const group of groups) {
      const messages = Array.from(group.values()).filter((message) => requested.get(message._id) === message)
      if (messages.length > 0) {
        createBatch(messages)
      }
    }
  }

  function clear (): void {
    pending.clear()
    requested.clear()
    assignments.clear()
    results.clear()
    for (const batch of batches) {
      batch.active = false
      batch.query.unsubscribe()
    }
    batches.clear()
    set(new Map())
  }

  return {
    replies: { subscribe },
    request: (message) => {
      if (closed) return
      if (currentObject !== undefined && currentObject !== message.attachedTo) {
        clear()
      }
      currentObject = message.attachedTo
      if (requested.has(message._id)) return
      requested.set(message._id, message)

      if ((message.replies ?? 0) > dedicatedPreviewThreshold) {
        createBatch([message], true)
        return
      }

      const group = pending.get(message.space) ?? new Map<Ref<ActivityMessage>, ActivityMessage>()
      group.set(message._id, message)
      pending.set(message.space, group)
      if (!scheduled) {
        scheduled = true
        queueMicrotask(flush)
      }
    },
    expand: (message) => {
      if (closed) return
      const batch = assignments.get(message._id)
      if (batch === undefined || !batch.dedicated || batch.expanded) return
      batch.expanded = true
      load(batch)
    },
    release: (id) => {
      if (closed) return
      const message = requested.get(id)
      if (message === undefined) return

      requested.delete(id)
      const group = pending.get(message.space)
      group?.delete(id)
      if (group?.size === 0) {
        pending.delete(message.space)
      }
      results.delete(id)
      const batch = assignments.get(id)
      assignments.delete(id)
      if (batch !== undefined && !Array.from(assignments.values()).includes(batch)) {
        batch.active = false
        batch.query.unsubscribe()
        batches.delete(batch)
      }
      set(new Map(results))
    },
    unsubscribe: () => {
      closed = true
      clear()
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
