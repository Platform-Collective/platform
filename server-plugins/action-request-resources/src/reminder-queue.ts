// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  actionRequestId,
  actionRequestReminderPrefix,
  actionRequestReminderTimers,
  getActionRequestReminderSchedule,
  resolveActionRequestReminderSettings,
  type ActionRequest,
  type ActionRequestReminderTimer
} from '@hcengineering/action-request'
import core, { type Tx, type TxCUD } from '@hcengineering/core'
import { QueueTopic, type TriggerControl } from '@hcengineering/server-core'

type TimeMachineMessage = ActionRequestReminderTimer | { type: 'cancel', id: string }

export async function cancelActionRequestReminders (control: TriggerControl, request: ActionRequest): Promise<void> {
  const revision = request.reminderScheduleId
  if (revision === undefined || request.nextReminderOn == null) return
  const producer = control.queue?.getProducer<TimeMachineMessage>(control.ctx, QueueTopic.TimeMachine)
  try {
    await producer?.send(control.ctx, control.workspace.uuid, [
      { type: 'cancel', id: `${actionRequestReminderPrefix(request._id, revision)}%` }
    ])
  } catch (error) {
    control.ctx.error('Could not cancel action request timers', { error, requestId: request._id })
  }
}

interface ScheduleOptions {
  useWorkspaceDefaults?: boolean
  enableReminders?: boolean
}

export async function reminderScheduleFields (
  control: TriggerControl,
  request: ActionRequest,
  scheduleId: string,
  now: number,
  options: ScheduleOptions = {}
): Promise<Partial<ActionRequest>> {
  const workspace =
    options.useWorkspaceDefaults === true
      ? (
          await control.findAll(
            control.ctx,
            actionRequest.class.WorkspaceActionRequestSettings,
            { _id: actionRequest.ids.WorkspaceActionRequestSettings },
            { limit: 1 }
          )
        )[0]
      : undefined
  const settings = resolveActionRequestReminderSettings(request, workspace)
  const configuration = control.modelDb.findAllSync(core.class.PluginConfiguration, { pluginId: actionRequestId })[0]
  if (
    options.useWorkspaceDefaults !== true &&
    options.enableReminders !== true &&
    request.reminderModuleModifiedOn !== configuration.modifiedOn
  ) {
    settings.reminderEnabled = false
  }
  return {
    ...settings,
    reminderScheduleId: scheduleId,
    reminderModuleModifiedOn: configuration.modifiedOn,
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
    if (timers.length > 0) await producer.send(control.ctx, control.workspace.uuid, timers)
  }
  return []
}
