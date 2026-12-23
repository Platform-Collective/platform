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

function comment (_id: string): Ref<ActivityMessage> {
  return _id as Ref<ActivityMessage>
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
    const planned: ActivityRepliesController & {
      setMessages?: (objectId: ActivityMessage['attachedTo'], messages: ActivityMessage[]) => void
    } = controller
    planned.setMessages?.(parents[0].attachedTo, parents)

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

  it('groups cards requested in the same window into one immutable query', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)

    controller.request(parent('comment-b'))
    controller.request(parent('comment-b'))
    controller.request(parent('comment-a'))
    await Promise.resolve()

    const calls = queryCalls(queries)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe(activity.class.ActivityMessage)
    expect(calls[0][1]).toEqual({
      attachedTo: { $in: ['comment-a', 'comment-b'] },
      space,
      collection: 'replies'
    })
    expect(calls[0][3]).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true
    })

    controller.release(comment('comment-a'))
    expect(queryCalls(queries)).toHaveLength(1)
    controller.unsubscribe()
  })

  it('keeps replies grouped by comment when independent batches load', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)

    controller.request(parent('comment-a'))
    await Promise.resolve()
    controller.request(parent('comment-b'))
    await Promise.resolve()

    const calls = queryCalls(queries)
    const repliesA = [message('reply-a-new', 'comment-a', 300), message('reply-a-old', 'comment-a', 100)]
    const repliesB = [message('reply-b-new', 'comment-b', 400), message('reply-b-old', 'comment-b', 200)]
    calls[0][2](repliesA)
    calls[1][2](repliesB)

    const grouped = get(controller.replies)
    expect(grouped.get(comment('comment-a'))).toEqual(repliesA)
    expect(grouped.get(comment('comment-b'))).toEqual(repliesB)
    controller.unsubscribe()
  })

  it('loads a limited preview for a busy card and every reply on expansion', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const busyParent = parent('comment-busy', 'object-a', space, 21)

    controller.request(busyParent)
    await Promise.resolve()

    let calls = queryCalls(queries)
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toEqual({
      attachedTo: { $in: ['comment-busy'] },
      space,
      collection: 'replies'
    })
    expect(calls[0][3]).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true,
      limit: 3
    })

    const preview = [
      message('reply-21', 'comment-busy', 2100),
      message('reply-20', 'comment-busy', 2000),
      message('reply-19', 'comment-busy', 1900)
    ]
    calls[0][2](preview)
    expect(get(controller.replies).get(comment('comment-busy'))).toEqual(preview)

    controller.expand(busyParent)
    calls = queryCalls(queries)
    expect(calls).toHaveLength(2)
    expect(calls[1][1]).toEqual(calls[0][1])
    expect(calls[1][3]).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true
    })

    const allReplies = Array.from({ length: 21 }, (_, index) =>
      message(`reply-${index + 1}`, 'comment-busy', (index + 1) * 100)
    )
    calls[1][2](allReplies)
    expect(get(controller.replies).get(comment('comment-busy'))).toEqual(allReplies)
    controller.unsubscribe()
  })

  it('unsubscribes a batch when its last card is released', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)

    controller.request(parent('comment-a'))
    await Promise.resolve()
    controller.release(comment('comment-a'))

    const activeQuery = queries.find(({ queryFn }) => queryFn.mock.calls.length > 0)
    expect(activeQuery?.unsubscribe).toHaveBeenCalledTimes(1)
    expect(queryCalls(queries)).toHaveLength(1)
    expect(get(controller.replies).size).toBe(0)
    controller.unsubscribe()
  })

  it('unsubscribes on teardown and ignores late registrations', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)

    controller.request(parent('comment-a'))
    await Promise.resolve()
    controller.unsubscribe()
    controller.request(parent('comment-b'))
    await Promise.resolve()

    const activeQuery = queries.find(({ queryFn }) => queryFn.mock.calls.length > 0)
    expect(activeQuery?.unsubscribe).toHaveBeenCalledTimes(1)
    expect(queryCalls(queries)).toHaveLength(1)
  })

  it('does not let a shared batch overwrite released or re-requested cards', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const parentA = parent('comment-a')
    const parentB = parent('comment-b')
    const staleA = [message('reply-a-stale', 'comment-a', 100)]
    const freshA = [message('reply-a-fresh', 'comment-a', 300)]
    const repliesB = [message('reply-b', 'comment-b', 200)]

    controller.request(parentA)
    controller.request(parentB)
    await Promise.resolve()
    let calls = queryCalls(queries)
    const oldBatchCallback = calls[0][2]
    oldBatchCallback([...staleA, ...repliesB])

    controller.release(comment('comment-a'))
    oldBatchCallback([...staleA, ...repliesB])
    expect(get(controller.replies).get(comment('comment-a'))).toBeUndefined()

    controller.request(parentA)
    await Promise.resolve()
    calls = queryCalls(queries)
    expect(calls[1][1].attachedTo.$in).toEqual(['comment-a'])
    calls[1][2](freshA)
    oldBatchCallback([...staleA, ...repliesB])
    expect(get(controller.replies).get(comment('comment-a'))).toEqual(freshA)

    controller.release(comment('comment-b'))
    expect(get(controller.replies).get(comment('comment-a'))).toEqual(freshA)
    controller.unsubscribe()
  })

  it('separates cards requested in the same window by message space', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const otherSpace = 'space:other' as Ref<Space>

    controller.request(parent('comment-a', 'object-a', space))
    controller.request(parent('comment-b', 'object-a', otherSpace))
    await Promise.resolve()

    const calls = queryCalls(queries)
    expect(calls).toHaveLength(2)
    expect(calls[0][1]).toEqual({
      attachedTo: { $in: ['comment-a'] },
      space,
      collection: 'replies'
    })
    expect(calls[1][1]).toEqual({
      attachedTo: { $in: ['comment-b'] },
      space: otherSpace,
      collection: 'replies'
    })
    controller.unsubscribe()
  })

  it('clears previous results and uses the new message space when the object changes', async () => {
    const { factory, queries } = createQueryFactory()
    const controller = createController(factory)
    const otherSpace = 'space:other' as Ref<Space>
    const parentA = parent('comment-a', 'object-a', space)
    const parentB = parent('comment-b', 'object-b', otherSpace)
    const repliesA = [message('reply-a', 'comment-a', 100)]
    const repliesB = [message('reply-b', 'comment-b', 200)]

    controller.request(parentA)
    await Promise.resolve()
    let calls = queryCalls(queries)
    calls[0][2](repliesA)
    expect(get(controller.replies).get(comment('comment-a'))).toEqual(repliesA)

    controller.request(parentB)
    await Promise.resolve()
    calls = queryCalls(queries)
    expect(get(controller.replies).size).toBe(0)
    expect(calls[1][1]).toEqual({
      attachedTo: { $in: ['comment-b'] },
      space: otherSpace,
      collection: 'replies'
    })

    calls[0][2](repliesA)
    expect(get(controller.replies).size).toBe(0)
    calls[1][2](repliesB)
    expect(get(controller.replies).get(comment('comment-a'))).toBeUndefined()
    expect(get(controller.replies).get(comment('comment-b'))).toEqual(repliesB)
    controller.unsubscribe()
  })
})
