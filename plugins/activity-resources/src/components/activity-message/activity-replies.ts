// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DisplayActivityMessage } from '@hcengineering/activity'
import { type Doc, type FindOptions, type Ref, SortingOrder, type Space } from '@hcengineering/core'
import type { LiveQuery } from '@hcengineering/presentation'
import { getContext, setContext } from 'svelte'
import { readable, writable, type Readable } from 'svelte/store'

const repliesContext = 'activity-replies-controller'
const replyPreviewSize = 3
const dedicatedPreviewThreshold = 20
const replyBlockSize = 25

type ActivityRepliesByMessage = Map<Ref<ActivityMessage>, DisplayActivityMessage[]>

interface ReplyBlock {
  replies: Readable<ActivityRepliesByMessage>
  load: () => void
  expand: () => void
  unsubscribe: () => void
}

export interface ActivityRepliesController {
  setMessages: (objectId: Ref<Doc>, messages: ActivityMessage[]) => void
  getBlock: (message: ActivityMessage) => ReplyBlock | undefined
  request: (message: ActivityMessage) => void
  unsubscribe: () => void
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

function createReplyBlock (
  createQuery: () => LiveQuery,
  space: Ref<Space>,
  ids: Array<Ref<ActivityMessage>>,
  limit?: number
): ReplyBlock {
  const replies = writable<ActivityRepliesByMessage>(new Map())
  let query: LiveQuery | undefined
  let revision = 0
  let closed = false

  function load (): void {
    query ??= createQuery()
    const requestedRevision = ++revision
    query.query(
      activity.class.ActivityMessage,
      { attachedTo: { $in: ids }, space, collection: 'replies' },
      (result: DisplayActivityMessage[]) => {
        if (revision !== requestedRevision) return
        const grouped: ActivityRepliesByMessage = new Map()
        for (const reply of result) {
          const parent = reply.attachedTo as Ref<ActivityMessage>
          const rows = grouped.get(parent) ?? []
          rows.push(reply)
          grouped.set(parent, rows)
        }
        replies.set(grouped)
      },
      getActivityRepliesQueryOptions(limit)
    )
  }

  return {
    replies: { subscribe: replies.subscribe },
    load: () => {
      if (!closed && query === undefined) load()
    },
    expand: () => {
      if (closed || query === undefined || limit === undefined) return
      limit = undefined
      load()
    },
    unsubscribe: () => {
      closed = true
      revision++
      query?.unsubscribe()
      replies.set(new Map())
    }
  }
}

export function createActivityRepliesController (createQuery: () => LiveQuery): ActivityRepliesController {
  const assignments = new Map<Ref<Space>, Map<Ref<ActivityMessage>, ReplyBlock>>()
  const blocks = new Set<ReplyBlock>()
  let currentObject: Ref<Doc> | undefined

  function clear (): void {
    for (const block of blocks) block.unsubscribe()
    blocks.clear()
    assignments.clear()
  }

  function getBlock (message: ActivityMessage): ReplyBlock | undefined {
    if (message.attachedTo !== currentObject) return
    return assignments.get(message.space)?.get(message._id)
  }

  function setMessages (objectId: Ref<Doc>, messages: ActivityMessage[]): void {
    if (currentObject !== objectId) {
      clear()
      currentObject = objectId
    }

    // Only assign newly eligible messages. Visibility and later list changes leave existing blocks intact.
    const unassigned = new Map<Ref<Space>, Map<Ref<ActivityMessage>, ActivityMessage>>()
    for (const message of messages) {
      if (message.attachedTo !== objectId || (message.replies ?? 0) === 0 || getBlock(message) !== undefined) continue
      const group = unassigned.get(message.space) ?? new Map<Ref<ActivityMessage>, ActivityMessage>()
      group.set(message._id, message)
      unassigned.set(message.space, group)
    }

    for (const [space, messages] of unassigned) {
      const byId = assignments.get(space) ?? new Map<Ref<ActivityMessage>, ReplyBlock>()
      assignments.set(space, byId)
      const shared: Array<Ref<ActivityMessage>> = []

      function addBlock (ids: Array<Ref<ActivityMessage>>, limit?: number): void {
        const block = createReplyBlock(createQuery, space, ids, limit)
        blocks.add(block)
        for (const id of ids) byId.set(id, block)
      }

      for (const message of messages.values()) {
        if ((message.replies ?? 0) > dedicatedPreviewThreshold) {
          addBlock([message._id], replyPreviewSize)
        } else {
          shared.push(message._id)
        }
      }
      for (let index = 0; index < shared.length; index += replyBlockSize) {
        addBlock(shared.slice(index, index + replyBlockSize))
      }
    }
  }

  return {
    setMessages,
    getBlock,
    request: (message) => getBlock(message)?.load(),
    unsubscribe: () => {
      currentObject = undefined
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
