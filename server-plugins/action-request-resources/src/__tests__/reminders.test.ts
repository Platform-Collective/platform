// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  ActionRequestStatus,
  type ActionRequest,
  type ActionRequestReminderSettings
} from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Doc, PersonId, Ref, Space } from '@hcengineering/core'
import { getActionRequestReminderSchedule } from '../reminders'

const day = 24 * 60 * 60 * 1000
const settings: ActionRequestReminderSettings = {
  reminderEnabled: true,
  reminderInterval: 2,
  reminderIntervalUnit: 'days',
  reminderLimit: 3
}

function request (overrides: Partial<ActionRequest> = {}): ActionRequest {
  return {
    _id: 'request' as Ref<ActionRequest>,
    _class: actionRequest.class.ActionRequest,
    space: 'project' as Ref<Space>,
    attachedTo: 'issue' as Ref<Doc>,
    attachedToClass: actionRequest.mixin.ActionRequestTarget,
    collection: 'actionRequests',
    kind: 'response',
    requester: 'requester' as Ref<Person>,
    assignee: 'assignee' as Ref<Person>,
    status: ActionRequestStatus.Pending,
    viaMention: false,
    modifiedBy: 'requester-social' as PersonId,
    modifiedOn: 0,
    createdOn: 0,
    ...overrides
  }
}

describe('action request reminder schedule', () => {
  it('requires an opt-in before scheduling reminders', () => {
    expect(getActionRequestReminderSchedule(request(), undefined, 0)).toEqual([])
  })

  it('schedules exactly three reminders two days apart without a due date', () => {
    expect(getActionRequestReminderSchedule(request(), settings, 0)).toEqual([
      { sequence: 1, targetDate: 2 * day },
      { sequence: 2, targetDate: 4 * day },
      { sequence: 3, targetDate: 6 * day }
    ])
  })

  it('uses the due date as the first reminder and preserves the configured cadence', () => {
    expect(getActionRequestReminderSchedule(request({ dueDate: day }), settings, 0)).toEqual([
      { sequence: 1, targetDate: day },
      { sequence: 2, targetDate: 3 * day },
      { sequence: 3, targetDate: 5 * day }
    ])
  })

  it('schedules only unsent reminders after the first delivery', () => {
    const current = request({ remindersSent: 1, lastReminderOn: day, dueDate: day })
    expect(getActionRequestReminderSchedule(current, settings, day)).toEqual([
      { sequence: 2, targetDate: 3 * day },
      { sequence: 3, targetDate: 5 * day }
    ])
  })

  it.each([ActionRequestStatus.Responded, ActionRequestStatus.Completed, ActionRequestStatus.Cancelled])(
    'stops reminders for %s requests',
    (status) => {
      expect(getActionRequestReminderSchedule(request({ status }), settings, 0)).toEqual([])
    }
  )

  it('supports per-request disable and hourly overrides', () => {
    expect(getActionRequestReminderSchedule(request({ reminderEnabled: false }), settings, 0)).toEqual([])
    expect(
      getActionRequestReminderSchedule(
        request({ reminderInterval: 6, reminderIntervalUnit: 'hours', reminderLimit: 2 }),
        settings,
        0
      )
    ).toEqual([
      { sequence: 1, targetDate: 6 * 60 * 60 * 1000 },
      { sequence: 2, targetDate: 12 * 60 * 60 * 1000 }
    ])
  })

  it('waits a full interval before reminding about an already overdue request', () => {
    expect(getActionRequestReminderSchedule(request({ createdOn: -10 * day }), settings, 0)).toEqual([
      { sequence: 1, targetDate: 2 * day },
      { sequence: 2, targetDate: 4 * day },
      { sequence: 3, targetDate: 6 * day }
    ])
  })
})
