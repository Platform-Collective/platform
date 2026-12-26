// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DisplayActivityMessage } from '@hcengineering/activity'
import { type Ref, SortingOrder, type Space } from '@hcengineering/core'
import type { LiveQuery } from '@hcengineering/presentation'
import { get } from 'svelte/store'
import {
  type ActivityRepliesController,
  createActivityRepliesController,
  getActivityRepliesPreview,
  getActivityRepliesQueryOptions
} from '../components/activity-message/activity-replies'

const space = 'space:activity' as Ref<Space>

function message (_id: string, attachedTo: string, createdOn: number): DisplayActivityMessage {
  return { _id, attachedTo, createdOn } as unknown as DisplayActivityMessage
}

function parent (
  _id: string,
  attachedTo: string = 'object-a',
  messageSpace: Ref<Space> = space,
  replies: number = 3
): ActivityMessage {
  return { _id, attachedTo, space: messageSpace, collection: 'comments', replies } as unknown as ActivityMessage
}

function createQueryDouble (): { query: LiveQuery, queryFn: jest.Mock, unsubscribe: jest.Mock } {
  const queryFn = jest.fn()
  const unsubscribe = jest.fn()
  const query = { query: queryFn, unsubscribe } as unknown as LiveQuery

  return { query, queryFn, unsubscribe }
}

function createQueryFactory (): { factory: () => LiveQuery, queries: Array<ReturnType<typeof createQueryDouble>> } {
  const queries: Array<ReturnType<typeof createQueryDouble>> = []
  const factory = (): LiveQuery => {
    const query = createQueryDouble()
    queries.push(query)
    return query.query
  }

  return { factory, queries }
}

function createController (factory: () => LiveQuery): ActivityRepliesController {
  return createActivityRepliesController(factory)
}

type QueryCall = [
  classRef: unknown,
  query: { attachedTo: { $in: string[] } },
  callback: (result: DisplayActivityMessage[]) => void,
  options: unknown
]

function queryCalls (queries: Array<ReturnType<typeof createQueryDouble>>): QueryCall[] {
  return queries.flatMap(({ queryFn }) => queryFn.mock.calls) as QueryCall[]
}

function blockFor (
  controller: ActivityRepliesController,
  message: ActivityMessage
): NonNullable<ReturnType<ActivityRepliesController['getBlock']>> {
  const block = controller.getBlock(message)
  if (block === undefined) throw new Error(`Missing reply block for ${message._id}`)
  return block
}

describe('activity reply preview', () => {
  it('loads replies with reactions without a global result limit', () => {
    expect(getActivityRepliesQueryOptions()).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true
    })
  })

  it('limits a dedicated reply preview to three rows', () => {
    expect(getActivityRepliesQueryOptions(3)).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true,
      limit: 3
    })
  })

  it('shows the three newest replies oldest first and keeps the remaining count', () => {
    const replies = [
      message('reply-5', 'comment-1', 500),
      message('reply-4', 'comment-1', 400),
      message('reply-3', 'comment-1', 300),
      message('reply-2', 'comment-1', 200),
      message('reply-1', 'comment-1', 100)
    ]

    expect(getActivityRepliesPreview(replies, 5, false)).toEqual({
      replies: [replies[2], replies[1], replies[0]],
      remaining: 2
    })
  })

  it('shows every reply oldest first when the preview is expanded', () => {
    const replies = [
      message('reply-5', 'comment-1', 500),
      message('reply-4', 'comment-1', 400),
      message('reply-3', 'comment-1', 300),
      message('reply-2', 'comment-1', 200),
      message('reply-1', 'comment-1', 100)
    ]

    expect(getActivityRepliesPreview(replies, 5, true)).toEqual({
      replies: [...replies].reverse(),
      remaining: 0
    })
  })
})

describe('shared activity reply query', () => {
  it('keeps at most four live queries and reads every reply once as 100 cards become visible', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const parents = Array.from({ length: 100 }, (_, index) => parent(`comment-${index}`))
    controller.setMessages(parents[0].attachedTo, parents)

    const requestedParents: string[] = []
    let deliveredRows = 0
    let peakActive = 0
    let processedCalls = 0

    expect(queryCalls(queries)).toHaveLength(0)
    for (const card of parents) {
      controller.request(card)
      await Promise.resolve()

      const calls = queryCalls(queries)
      for (const [, query, callback] of calls.slice(processedCalls)) {
        const ids = query.attachedTo.$in
        requestedParents.push(...ids)
        const replies = ids.flatMap((id) => [
          message(`reply-${id}-3`, id, 300),
          message(`reply-${id}-2`, id, 200),
          message(`reply-${id}-1`, id, 100)
        ])
        callback(replies)
        deliveredRows += replies.length
      }
      processedCalls = calls.length
      peakActive = Math.max(peakActive, queries.filter(({ unsubscribe }) => unsubscribe.mock.calls.length === 0).length)
    }

    expect(requestedParents).toHaveLength(100)
    expect(new Set(requestedParents).size).toBe(100)
    expect(deliveredRows).toBe(300)
    expect(peakActive).toBeLessThanOrEqual(4)
    expect(processedCalls).toBeLessThanOrEqual(4)
    controller.unsubscribe()
  })

  it('fills four shared blocks when 100 comments receive their first reply in separate updates', () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const messages = Array.from({ length: 100 }, (_, index) => parent(`comment-${index}`, 'object-a', space, 0))
    const objectId = messages[0].attachedTo

    for (let index = 0; index < messages.length; index++) {
      messages[index] = { ...messages[index], replies: 3 }
      controller.setMessages(objectId, messages)
      controller.request(messages[index])

      const calls = queryCalls(queries)
      const [, query, callback] = calls[calls.length - 1]
      callback(query.attachedTo.$in.map((id) => message(`reply-${id}`, id, index)))
    }

    expect(queries).toHaveLength(4)
    expect(queries.filter(({ unsubscribe }) => unsubscribe.mock.calls.length === 0)).toHaveLength(4)
    expect(queryCalls(queries)).toHaveLength(100)
    expect(queries.map(({ queryFn }) => queryFn.mock.calls.length)).toEqual([25, 25, 25, 25])
    expect(queryCalls(queries)[99][1].attachedTo.$in).toEqual(
      Array.from({ length: 25 }, (_, index) => `comment-${index + 75}`)
    )
    controller.unsubscribe()
  })

  it('keeps queries fixed across list changes and fills the latest block with newly eligible messages', () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const first = parent('first')
    const second = parent('second')
    const empty = parent('empty', 'object-a', space, 0)
    const added = parent('added')
    const objectId = first.attachedTo

    controller.setMessages(objectId, [first, second, empty])
    controller.request(empty)
    expect(queryCalls(queries)).toHaveLength(0)
    controller.request(second)
    const initial = queryCalls(queries)[0]
    expect(initial[0]).toBe(activity.class.ActivityMessage)
    expect(initial[1]).toEqual({
      attachedTo: { $in: ['first', 'second'] },
      space,
      collection: 'replies'
    })
    expect(initial[3]).toEqual(getActivityRepliesQueryOptions())
    const firstReply = message('first-reply', 'first', 100)
    const firstBlock = blockFor(controller, first)
    initial[2]([firstReply])

    const withFirstReply = { ...empty, replies: 1 }
    controller.setMessages(objectId, [added, second, withFirstReply])
    expect(queryCalls(queries)).toHaveLength(2)
    expect(get(firstBlock.replies).get(first._id)).toEqual([firstReply])
    initial[2]([])
    expect(get(firstBlock.replies).get(first._id)).toEqual([firstReply])
    controller.request(added)
    controller.request(withFirstReply)
    controller.request(second)

    const calls = queryCalls(queries)
    expect(calls.map(([, query]) => query.attachedTo.$in)).toEqual([
      ['first', 'second'],
      ['first', 'second', 'added', 'empty']
    ])
    expect(queries).toHaveLength(1)
    expect(queries[0].unsubscribe).not.toHaveBeenCalled()
    controller.unsubscribe()
  })

  it('updates live additions and deletions only in the affected block', () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const first = parent('first')
    const otherSpace = 'space:other' as Ref<Space>
    const second = parent('second', 'object-a', otherSpace)
    controller.setMessages(first.attachedTo, [first, second])
    controller.request(first)
    controller.request(second)

    const calls = queryCalls(queries)
    expect(calls[1][1]).toEqual({
      attachedTo: { $in: ['second'] },
      space: otherSpace,
      collection: 'replies'
    })
    const firstBlock = blockFor(controller, first)
    const secondUpdate = jest.fn()
    const unsubscribe = blockFor(controller, second).replies.subscribe(secondUpdate)

    const older = [4, 3, 2, 1].map((time) => message(`reply-${time}`, 'first', time))
    const newest = message('reply-5', 'first', 5)
    const secondReply = message('second-reply', 'second', 1)
    calls[0][2](older)
    calls[1][2]([secondReply])
    secondUpdate.mockClear()

    calls[0][2]([newest, ...older])
    expect(getActivityRepliesPreview(get(firstBlock.replies).get(first._id) ?? [], 5, false)).toEqual({
      replies: [older[1], older[0], newest],
      remaining: 2
    })
    calls[0][2](older)
    expect(getActivityRepliesPreview(get(firstBlock.replies).get(first._id) ?? [], 4, false)).toEqual({
      replies: [older[2], older[1], older[0]],
      remaining: 1
    })
    calls[0][2]([])
    expect(get(firstBlock.replies).has(first._id)).toBe(false)
    expect(secondUpdate).not.toHaveBeenCalled()
    expect(get(blockFor(controller, second).replies).get(second._id)).toEqual([secondReply])
    expect(queryCalls(queries)).toHaveLength(2)
    unsubscribe()
    controller.unsubscribe()
  })

  it('loads a limited preview for a busy card and every reply on expansion', () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const ordinary = parent('ordinary')
    const busy = parent('busy', 'object-a', space, 21)
    controller.setMessages(busy.attachedTo, [ordinary, busy])
    controller.request(ordinary)
    expect(queryCalls(queries).map(([, query]) => query.attachedTo.$in)).toEqual([['ordinary']])

    controller.request(busy)
    const block = blockFor(controller, busy)
    const [, previewQuery, previewCallback, previewOptions] = queryCalls(queries)[1]
    expect(previewQuery).toEqual({ attachedTo: { $in: ['busy'] }, space, collection: 'replies' })
    expect(previewOptions).toEqual(getActivityRepliesQueryOptions(3))

    const allReplies = Array.from({ length: 21 }, (_, index) => message(`reply-${21 - index}`, 'busy', 21 - index))
    const preview = allReplies.slice(0, 3)
    previewCallback(preview)
    expect(get(block.replies).get(busy._id)).toEqual(preview)

    block.expand()
    block.expand()
    const calls = queryCalls(queries)
    expect(calls).toHaveLength(3)
    expect(calls[2][1]).toEqual(previewQuery)
    expect(calls[2][3]).toEqual(getActivityRepliesQueryOptions())
    calls[2][2](allReplies)
    previewCallback(preview)
    expect(get(block.replies).get(busy._id)).toEqual(allReplies)
    controller.unsubscribe()
  })

  it('releases old queries on an object change and ignores late replies', () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const otherSpace = 'space:other' as Ref<Space>
    const first = parent('first')
    const second = parent('second', 'object-b', otherSpace)
    const firstReply = message('first-reply', 'first', 100)
    const secondReply = message('second-reply', 'second', 200)

    controller.setMessages(first.attachedTo, [first])
    controller.request(first)
    const firstBlock = blockFor(controller, first)
    const [, , firstDelivery] = queryCalls(queries)[0]
    firstDelivery([firstReply])
    expect(get(firstBlock.replies).get(first._id)).toEqual([firstReply])

    controller.setMessages(second.attachedTo, [first, second])
    controller.request(first)
    controller.request(second)
    const secondBlock = blockFor(controller, second)
    const calls = queryCalls(queries)
    expect(calls).toHaveLength(2)
    expect(queries[0].unsubscribe).toHaveBeenCalledTimes(1)
    expect(calls[1][1]).toEqual({
      attachedTo: { $in: ['second'] },
      space: otherSpace,
      collection: 'replies'
    })

    calls[1][2]([secondReply])
    firstDelivery([firstReply])
    expect(get(firstBlock.replies).size).toBe(0)
    expect(get(secondBlock.replies).get(second._id)).toEqual([secondReply])

    controller.unsubscribe()
    controller.request(second)
    calls[1][2]([secondReply])
    expect(queryCalls(queries)).toHaveLength(2)
    expect(queries[1].unsubscribe).toHaveBeenCalledTimes(1)
    expect(get(secondBlock.replies).size).toBe(0)
  })
})
