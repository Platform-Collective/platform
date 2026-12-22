// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  actionRequestReminderPrefix,
  actionRequestReminderTimers,
  getActionRequestReminderSchedule,
  resolveActionRequestReminderSettings,
  type ActionRequest,
  type ActionRequestReminderTimer
} from '@hcengineering/action-request'
import core, { type Ref, type Tx, type TxCUD } from '@hcengineering/core'
import { QueueTopic, type TriggerControl } from '@hcengineering/server-core'

type TimeMachineMessage = ActionRequestReminderTimer | { type: 'cancel', id: string }

function cancelMessage (requestId: Ref<ActionRequest>): TimeMachineMessage {
  return { type: 'cancel', id: `${actionRequestReminderPrefix(requestId)}%` }
}

export async function cancelActionRequestReminders (
  control: TriggerControl,
  requestId: Ref<ActionRequest>
): Promise<void> {
  const producer = control.queue?.getProducer<TimeMachineMessage>(control.ctx, QueueTopic.TimeMachine)
  try {
    await producer?.send(control.ctx, control.workspace.uuid, [cancelMessage(requestId)])
  } catch (error) {
    control.ctx.error('Could not cancel action request timers', { error, requestId })
  }
}

export async function reminderScheduleFields (
  control: TriggerControl,
  request: ActionRequest,
  scheduleId: string,
  now: number
): Promise<Partial<ActionRequest>> {
  const workspace = (
    await control.findAll(
      control.ctx,
      actionRequest.class.WorkspaceActionRequestSettings,
      { _id: actionRequest.ids.WorkspaceActionRequestSettings },
      { limit: 1 }
    )
  )[0]
  const settings = resolveActionRequestReminderSettings(request, workspace)
  return {
    ...settings,
    reminderScheduleId: scheduleId,
    nextReminderOn: getActionRequestReminderSchedule({ ...request, ...settings }, undefined, now)[0]?.targetDate ?? null
  }
}

export async function onReminderScheduleChanged (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const producer = control.queue?.getProducer<TimeMachineMessage>(control.ctx, QueueTopic.TimeMachine)
  if (producer === undefined) return []
  for (const tx of txes) {
    if (tx.modifiedBy === core.account.System) continue
    const id = (tx as TxCUD<ActionRequest>).objectId
    const request = (
      await control.findAll(control.ctx, actionRequest.class.ActionRequest, { _id: id }, { limit: 1 })
    )[0]
    if (request?.reminderScheduleId !== tx._id) continue
    const timers = actionRequestReminderTimers(request, undefined, tx.modifiedOn)
    await producer.send(control.ctx, control.workspace.uuid, [cancelMessage(id), ...timers])
  }
  return []
}
