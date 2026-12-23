// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DisplayActivityMessage } from '@hcengineering/activity'
import { type Ref, SortingOrder, type Space } from '@hcengineering/core'
import type { LiveQuery } from '@hcengineering/presentation'
import { get } from 'svelte/store'
import {
  createActivityRepliesController,
  getActivityRepliesPreview,
  getActivityRepliesQueryOptions
} from '../components/activity-message/activity-replies'

const space = 'space:activity' as Ref<Space>

function message (_id: string, attachedTo: string, createdOn: number): DisplayActivityMessage {
  return { _id, attachedTo, createdOn } as unknown as DisplayActivityMessage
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

describe('activity reply preview', () => {
  it('loads replies with reactions without a global result limit', () => {
    expect(getActivityRepliesQueryOptions()).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true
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
      message('reply-3', 'comment-1', 300),
      message('reply-2', 'comment-1', 200),
      message('reply-1', 'comment-1', 100)
    ]

    expect(getActivityRepliesPreview(replies, 3, true)).toEqual({
      replies: [replies[2], replies[1], replies[0]],
      remaining: 0
    })
  })
})

describe('shared activity reply query', () => {
  it('uses one attachedTo $in query and refreshes only when the ID set changes', () => {
    const { query, queryFn } = createQueryDouble()
    const controller = createActivityRepliesController(query, space)

    controller.request(comment('comment-b'))
    controller.request(comment('comment-b'))
    controller.request(comment('comment-a'))
    controller.request(comment('comment-a'))
    controller.release(comment('comment-missing'))

    expect(queryFn).toHaveBeenCalledTimes(2)
    expect(queryFn.mock.calls[0][0]).toBe(activity.class.ActivityMessage)
    expect(queryFn.mock.calls[0][1]).toEqual({
      attachedTo: { $in: ['comment-b'] },
      space,
      collection: 'replies'
    })
    expect(queryFn.mock.calls[0][3]).toEqual({
      sort: { createdOn: SortingOrder.Descending },
      lookup: { _id: { reactions: activity.class.Reaction } },
      showArchived: true
    })
    expect(queryFn.mock.calls[1][1]).toEqual({
      attachedTo: { $in: ['comment-a', 'comment-b'] },
      space,
      collection: 'replies'
    })
  })

  it('keeps replies grouped by comment when more cards load', () => {
    const { query, queryFn } = createQueryDouble()
    const controller = createActivityRepliesController(query, space)

    controller.request(comment('comment-a'))
    controller.request(comment('comment-b'))

    const callback = queryFn.mock.calls[1][2] as (result: DisplayActivityMessage[]) => void
    const replies = [
      message('reply-b-new', 'comment-b', 400),
      message('reply-a-new', 'comment-a', 300),
      message('reply-b-old', 'comment-b', 200),
      message('reply-a-old', 'comment-a', 100)
    ]
    callback(replies)

    const grouped = get(controller.replies)
    expect(grouped.get(comment('comment-a'))).toEqual([replies[1], replies[3]])
    expect(grouped.get(comment('comment-b'))).toEqual([replies[0], replies[2]])
  })

  it('unsubscribes when the last card is released', () => {
    const { query, queryFn, unsubscribe } = createQueryDouble()
    const controller = createActivityRepliesController(query, space)

    controller.request(comment('comment-a'))
    controller.release(comment('comment-a'))

    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(get(controller.replies).size).toBe(0)
  })

  it('unsubscribes on teardown and ignores late registrations', () => {
    const { query, queryFn, unsubscribe } = createQueryDouble()
    const controller = createActivityRepliesController(query, space)

    controller.request(comment('comment-a'))
    controller.unsubscribe()
    controller.request(comment('comment-b'))

    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(queryFn).toHaveBeenCalledTimes(1)
  })
})
