/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  actionRequestId,
  ActionRequestStatus,
  getActionRequestReminderSchedule,
  type ActionRequest
} from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import core, { type PluginConfiguration, type Ref } from '@hcengineering/core'
import type { Plugin } from '@hcengineering/platform'
import { pluginConfigurationStore } from '@hcengineering/presentation'
import tracker, { type Issue } from '@hcengineering/tracker'
import type { Writable } from 'svelte/store'

import ActionRequestRow from '../components/ActionRequestRow.svelte'
import Frame from './PopupFrame.svelte'
import Control from './ReminderControlStub.svelte'

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({}),
  pluginConfigurationStore: jest.requireActual('svelte/store').writable({ configuration: new Map() })
}))
jest.mock('@hcengineering/contact-resources', () => ({
  get PersonRefPresenter () {
    return Frame
  }
}))
jest.mock('@hcengineering/ui', () => ({
  get Button () {
    return Control
  },
  get Label () {
    return Control
  },
  get DatePresenter () {
    return Frame
  },
  get Icon () {
    return Frame
  }
}))
jest.mock('../components/ReminderSettingsEditor.svelte', () => ({
  __esModule: true,
  get default () {
    return Frame
  }
}))
jest.mock('../errors', () => ({ showActionRequestError: jest.fn() }))
jest.mock('../request-navigation', () => ({ navigateToRequestComment: jest.fn(), replyToRequestComment: jest.fn() }))

const moduleStore = pluginConfigurationStore as unknown as Writable<{
  configuration: Map<Plugin, Pick<PluginConfiguration, 'enabled' | 'modifiedOn'>>
}>

function render (
  limit: number,
  attempts: number | undefined,
  sent: number,
  options: { request?: Partial<ActionRequest>, recipient?: boolean, moduleRevision?: number } = {}
): {
  remaining: string | null | undefined
  followUp: boolean
  slots: number
  disabled: boolean
  skipped: boolean
} {
  const issue = { _id: 'issue', identifier: 'TEST-1', title: 'Example issue' } as unknown as Issue
  const request: ActionRequest = {
    _id: 'action-request' as Ref<ActionRequest>,
    _class: actionRequest.class.ActionRequest,
    space: core.space.Model,
    modifiedBy: core.account.System,
    attachedTo: issue._id,
    attachedToClass: tracker.class.Issue,
    collection: 'actionRequests',
    kind: 'response',
    requester: 'requester' as Ref<Person>,
    assignee: 'assignee' as Ref<Person>,
    viaMention: false,
    status: ActionRequestStatus.Pending,
    modifiedOn: 1,
    reminderEnabled: true,
    reminderLimit: limit,
    reminderAttempts: attempts,
    remindersSent: sent,
    reminderModuleModifiedOn: 1,
    ...options.request
  }
  moduleStore.set({
    configuration: new Map([[actionRequestId, { enabled: true, modifiedOn: options.moduleRevision ?? 1 }]])
  })
  const target = document.createElement('div')
  const row = new ActionRequestRow({
    target,
    props: { request, issue, currentPerson: options.recipient === true ? request.assignee : request.requester }
  })
  try {
    const control = (label: string): Element | null => target.querySelector(`[data-label="${label}"]`)
    return {
      remaining: control(actionRequest.string.RemindersRemaining)?.textContent,
      followUp: control(actionRequest.string.RemindNow) !== null,
      disabled: control(actionRequest.string.ReminderDisabled) !== null,
      skipped: control(`${actionRequestId}:string:LastReminderSkipped`) !== null,
      slots: getActionRequestReminderSchedule(request, undefined, 1).length
    }
  } finally {
    row.$destroy()
  }
}

it.each([
  { limit: 3, attempts: 1, sent: 0, remaining: 2 },
  { limit: 2, attempts: 2, sent: 1, remaining: 0 },
  { limit: 3, attempts: 1, sent: 2, remaining: 1 },
  { limit: 3, attempts: undefined, sent: 2, remaining: 1 }
])(
  'shows $remaining remaining slots for limit $limit, $attempts attempts and $sent deliveries',
  ({ limit, attempts, sent, remaining }) => {
    const result = render(limit, attempts, sent)
    expect(result.slots).toBe(remaining)
    expect(result.remaining).toBe(String(remaining))
    expect(result.followUp).toBe(remaining > 0)
  }
)

it('hides immediate follow-up after the final attempt was skipped', () => {
  expect(render(1, 1, 0).followUp).toBe(false)
})

it('shows the last skipped attempt to the requester', () => {
  const request = { lastReminderOn: 1, lastReminderAttemptOn: 2 }
  expect(render(3, 2, 1, { request }).skipped).toBe(true)
  expect(render(3, 2, 1, { request, recipient: true }).skipped).toBe(false)
})

it('shows a schedule invalidated by a module toggle as disabled', () => {
  const result = render(3, 0, 0, { moduleRevision: 2 })
  expect(result.disabled).toBe(true)
  expect(result.remaining).toBeUndefined()
  expect(result.followUp).toBe(false)
})

it('hides the disabled label on completed rows and for recipients', () => {
  expect(render(3, 0, 0, { request: { status: ActionRequestStatus.Completed } }).disabled).toBe(false)
  expect(render(3, 0, 0, { request: { reminderEnabled: false }, recipient: true }).disabled).toBe(false)
})
