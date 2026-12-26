// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  actionRequestId,
  ActionRequestStatus,
  getActionRequestReminderAttemptCount,
  MAX_ACTION_REQUEST_REMINDERS,
  MAX_ACTION_REQUEST_REMINDER_INTERVAL,
  resolveActionRequestReminderSettings,
  type ActionRequest,
  type ActionRequestReminderSettings
} from '@hcengineering/action-request'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import contact, { type Employee, type Person } from '@hcengineering/contact'
import core, {
  AccountRole,
  hasAccountRole,
  systemAccountUuid,
  TxProcessor,
  type AccountUuid,
  type Class,
  type Doc,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type TxCreateDoc,
  type TxCUD,
  type TxMixin,
  type TxUpdateDoc
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import type { TxValidatorControl } from '@hcengineering/server-core'
import tracker, { type Issue } from '@hcengineering/tracker'

const reminderFields = ['reminderEnabled', 'reminderInterval', 'reminderIntervalUnit', 'reminderLimit'] as const
const createFields = new Set([
  'kind',
  'requester',
  'assignee',
  'status',
  'message',
  'viaMention',
  'dueDate',
  ...reminderFields
])
const editableFields = new Set(['status', 'dueDate', 'reminderRequestedOn', ...reminderFields])
const counterFields = new Set(['actionRequests', 'openActionRequests'])
const counterMixin = actionRequest.mixin.ActionRequestTarget as string

function validReminderSettings (
  request: ActionRequestReminderSettings & Pick<ActionRequest, 'reminderRequestedOn'>
): boolean {
  return (
    (request.reminderEnabled === undefined || typeof request.reminderEnabled === 'boolean') &&
    (request.reminderInterval === undefined ||
      (Number.isSafeInteger(request.reminderInterval) &&
        request.reminderInterval > 0 &&
        request.reminderInterval <= MAX_ACTION_REQUEST_REMINDER_INTERVAL)) &&
    (request.reminderIntervalUnit === undefined || ['hours', 'days'].includes(request.reminderIntervalUnit)) &&
    (request.reminderLimit === undefined ||
      (Number.isSafeInteger(request.reminderLimit) &&
        request.reminderLimit >= 0 &&
        request.reminderLimit <= MAX_ACTION_REQUEST_REMINDERS)) &&
    (request.reminderRequestedOn === undefined ||
      request.reminderRequestedOn === null ||
      Number.isFinite(request.reminderRequestedOn))
  )
}

function isCounterKey (key: string): boolean {
  return (
    key === counterMixin || key.startsWith(`${counterMixin}.`) || key.split('.').some((part) => counterFields.has(part))
  )
}

function containsCounterWrite (value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(containsCounterWrite)
  return Object.entries(value).some(([key, nested]) => {
    if (isCounterKey(key)) return true
    if (
      key === '$rename' &&
      nested !== null &&
      typeof nested === 'object' &&
      Object.values(nested).some((target) => typeof target === 'string' && isCounterKey(target))
    ) {
      return true
    }
    return containsCounterWrite(nested)
  })
}

export function hasWorkspaceProjectAccess (space: Space, account: AccountUuid | undefined): boolean {
  return account !== undefined && space.members.includes(account)
}

interface RequestLocks {
  release: () => void
}

const requestLocks = new Map<string, Promise<void>>()

async function acquire (ctx: MeasureContext<SessionData>, objectIds: Ref<Doc>[]): Promise<RequestLocks> {
  const workspace = ctx.contextData.workspace.uuid
  const ids = [...new Set(objectIds as string[])].sort().map((id) => `${workspace}:${id}`)
  const previous: Promise<void>[] = []
  const tails: Array<Promise<void> | undefined> = []
  const releases: Array<() => void> = []

  for (const id of ids) {
    const predecessor = requestLocks.get(id)
    let release = (): void => {}
    const own = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = predecessor?.then(() => own) ?? own
    if (predecessor !== undefined) previous.push(predecessor)
    tails.push(tail)
    releases.push(release)
    requestLocks.set(id, tail)
  }

  await Promise.all(previous)
  return {
    release: () => {
      for (let index = 0; index < ids.length; index++) {
        releases[index]()
        if (requestLocks.get(ids[index]) === tails[index]) requestLocks.delete(ids[index])
      }
    }
  }
}

export function isActionRequestEnabled (control: Pick<TxValidatorControl, 'modelDb'>): boolean {
  const [configuration] = control.modelDb.findAllSync(core.class.PluginConfiguration, { pluginId: actionRequestId })
  return configuration?.enabled ?? false
}

class ActionRequestGuard {
  constructor (private readonly control: TxValidatorControl) {}

  checkCounters (ctx: MeasureContext<SessionData>, transactions: TxCUD<Doc>[]): void {
    if (ctx.contextData.account.uuid === systemAccountUuid) return

    for (const tx of transactions) {
      this.validateCounterAccess(ctx, tx)
    }
  }

  async checkRequests (ctx: MeasureContext<SessionData>, requests: TxCUD<Doc>[]): Promise<() => void> {
    if (ctx.contextData.account.uuid === systemAccountUuid) return () => {}
    if (!isActionRequestEnabled(this.control)) this.forbidden(ctx, 'Action requests are disabled for this workspace')

    const locks = await acquire(
      ctx,
      requests.map((tx) => tx.objectId)
    )
    try {
      const current = new Map<Ref<ActionRequest>, ActionRequest>()
      for (const tx of requests) {
        if (tx.objectClass === actionRequest.class.WorkspaceActionRequestSettings) {
          this.validateWorkspaceDefaults(ctx, tx)
        } else {
          await this.validate(ctx, tx as TxCUD<ActionRequest>, current)
        }
      }
      return locks.release
    } catch (err) {
      locks.release()
      throw err
    }
  }

  private validateWorkspaceDefaults (ctx: MeasureContext<SessionData>, tx: TxCUD<Doc>): void {
    if (
      !hasAccountRole(ctx.contextData.account, AccountRole.Maintainer) ||
      tx.objectId !== actionRequest.ids.WorkspaceActionRequestSettings ||
      tx.objectSpace !== core.space.Workspace
    ) {
      this.forbidden(ctx, 'Only workspace maintainers can set action request defaults')
    }
    const settings =
      tx._class === core.class.TxCreateDoc
        ? (tx as TxCreateDoc<Doc>).attributes
        : tx._class === core.class.TxUpdateDoc
          ? (tx as TxUpdateDoc<Doc>).operations
          : undefined
    const fields = new Set<string>(['enabled', ...reminderFields])
    if (
      settings === undefined ||
      Object.keys(settings).some((key) => !fields.has(key)) ||
      !validReminderSettings(settings)
    ) {
      this.forbidden(ctx, 'Invalid workspace action request defaults')
    }
  }

  private validateCounterAccess (ctx: MeasureContext<SessionData>, tx: TxCUD<Doc>): void {
    if (this.control.hierarchy.isDerived(tx.objectClass, actionRequest.class.ActionRequest)) return

    if (
      tx._class === core.class.TxMixin &&
      (tx as TxMixin<Doc, Doc>).mixin === actionRequest.mixin.ActionRequestTarget
    ) {
      this.forbidden(ctx, 'Action request counters are server-owned')
    }
    if (
      tx.attachedToClass !== undefined &&
      this.control.hierarchy.isDerived(tx.attachedToClass, actionRequest.mixin.ActionRequestTarget)
    ) {
      this.forbidden(ctx, 'Foreign documents cannot use the action request attachment')
    }
    if (tx.collection !== undefined && isCounterKey(tx.collection)) {
      this.forbidden(ctx, 'Foreign documents cannot use action request collections')
    }
    if (tx._class === core.class.TxCreateDoc || tx._class === core.class.TxMixin) {
      if (containsCounterWrite((tx as TxCreateDoc<Doc> | TxMixin<Doc, Doc>).attributes)) {
        this.forbidden(ctx, 'Action request counters are server-owned')
      }
    }
    if (tx._class !== core.class.TxUpdateDoc) return

    const operations = (tx as TxUpdateDoc<Doc>).operations as Record<string, unknown>
    if (containsCounterWrite(operations)) {
      this.forbidden(ctx, 'Action request counters are server-owned')
    }
    if (
      typeof operations.attachedToClass === 'string' &&
      this.control.hierarchy.isDerived(
        operations.attachedToClass as Ref<Class<Doc>>,
        actionRequest.mixin.ActionRequestTarget
      )
    ) {
      this.forbidden(ctx, 'Foreign documents cannot use the action request attachment')
    }
    if (typeof operations.collection === 'string' && isCounterKey(operations.collection)) {
      this.forbidden(ctx, 'Foreign documents cannot use action request collections')
    }
  }

  private async validate (
    ctx: MeasureContext<SessionData>,
    tx: TxCUD<ActionRequest>,
    current: Map<Ref<ActionRequest>, ActionRequest>
  ): Promise<void> {
    if (tx.space !== core.space.Tx) this.forbidden(ctx, 'Client transactions cannot be marked as derived')

    switch (tx._class) {
      case core.class.TxCreateDoc:
        await this.validateCreate(ctx, tx as TxCreateDoc<ActionRequest>, current)
        return
      case core.class.TxUpdateDoc:
        await this.validateUpdate(ctx, tx as TxUpdateDoc<ActionRequest>, current)
        return
      case core.class.TxRemoveDoc:
        return this.forbidden(ctx, 'Action requests can only be removed by server cascades')
      default:
        return this.forbidden(ctx, 'Mixin updates are not allowed on action requests')
    }
  }

  private async validateCreate (
    ctx: MeasureContext<SessionData>,
    tx: TxCreateDoc<ActionRequest>,
    current: Map<Ref<ActionRequest>, ActionRequest>
  ): Promise<void> {
    if (current.has(tx.objectId)) this.forbidden(ctx, 'Duplicate action request creation in one batch')
    const existing = await this.findRequest(ctx, tx.objectId)
    if (existing !== undefined) this.forbidden(ctx, 'Action request already exists')

    const request = TxProcessor.createDoc2Doc(tx)
    const attributes = tx.attributes as Record<string, unknown>
    if (Object.keys(attributes).some((key) => !createFields.has(key))) {
      this.forbidden(ctx, 'Invalid or server-owned action request field')
    }
    if (
      request.kind !== 'response' ||
      request.status !== ActionRequestStatus.Pending ||
      request.attachedToClass !== actionRequest.mixin.ActionRequestTarget ||
      request.collection !== 'actionRequests' ||
      request.assignee === request.requester ||
      (request.dueDate !== undefined && request.dueDate !== null && !Number.isFinite(request.dueDate)) ||
      typeof request.viaMention !== 'boolean' ||
      !validReminderSettings(request)
    ) {
      this.forbidden(ctx, 'Invalid initial action request state')
    }

    const actor = await this.personFor(ctx, tx.modifiedBy)
    if (actor === undefined || request.requester !== actor._id) {
      this.forbidden(ctx, 'The requester must be the acting account')
    }

    const issue = await this.findIssue(ctx, request.attachedTo as Ref<Issue>)
    if (issue === undefined || request.space !== issue.space || tx.objectSpace !== issue.space) {
      this.forbidden(ctx, 'Action request space must match its issue')
    }
    const space = await this.findSpace(ctx, issue.space)
    if (space === undefined) this.forbidden(ctx, 'Action request project not found')

    const requester = await this.findEmployee(ctx, request.requester)
    if (!hasWorkspaceProjectAccess(space, requester?.personUuid)) {
      this.forbidden(ctx, 'The requester has no access to the issue project')
    }
    const assignee = await this.findEmployee(ctx, request.assignee)
    if (!hasWorkspaceProjectAccess(space, assignee?.personUuid)) {
      this.forbidden(ctx, 'The assignee has no access to the issue project')
    }

    if (request.message !== undefined) {
      const message = (
        await this.control.findAllUnfiltered<ChatMessage>(
          ctx,
          chunter.class.ChatMessage,
          { _id: request.message as Ref<ChatMessage> },
          { limit: 1 }
        )
      )[0]
      if (message === undefined || message.attachedTo !== issue._id || message.space !== issue.space) {
        this.forbidden(ctx, 'The source comment must belong to the issue')
      }
    }

    current.set(request._id, request)
  }

  private async validateUpdate (
    ctx: MeasureContext<SessionData>,
    tx: TxUpdateDoc<ActionRequest>,
    current: Map<Ref<ActionRequest>, ActionRequest>
  ): Promise<void> {
    const request = current.get(tx.objectId) ?? (await this.findRequest(ctx, tx.objectId))
    if (request === undefined) this.forbidden(ctx, 'Action request not found')
    if (tx.objectSpace !== request.space) {
      this.forbidden(ctx, 'Action request object space does not match the stored document')
    }

    const operations = tx.operations as Record<string, unknown>
    const keys = Object.keys(operations)
    const unset = (operations.$unset as Record<string, unknown> | undefined) ?? {}
    const plainKeys = keys.filter((key) => !key.startsWith('$'))
    const touched = [...plainKeys, ...Object.keys(unset)]
    if (
      keys.some((key) => key.startsWith('$') && key !== '$unset') ||
      touched.some((key) => !editableFields.has(key)) ||
      Object.keys(unset).some((key) => key === 'status')
    ) {
      this.forbidden(ctx, 'Only status, due date and reminder settings can be changed')
    }
    if (keys.length === 0) this.forbidden(ctx, 'Empty action request updates are not allowed')

    const actor = await this.personFor(ctx, tx.modifiedBy)
    if (actor === undefined) this.forbidden(ctx, 'Acting person not found')
    const space = await this.findSpace(ctx, request.space)
    if (space === undefined || !hasWorkspaceProjectAccess(space, ctx.contextData.account.uuid)) {
      this.forbidden(ctx, 'The actor has no access to the issue project')
    }
    const isRequester = actor._id === request.requester
    if (touched.some((key) => key !== 'status') && !isRequester) {
      this.forbidden(ctx, 'Only the requester can change the due date or reminder settings')
    }
    if (operations.dueDate !== undefined && operations.dueDate !== null && !Number.isFinite(operations.dueDate)) {
      this.forbidden(ctx, 'Invalid action request due date')
    }
    if (plainKeys.includes('status')) {
      const status = Object.values(ActionRequestStatus).find((candidate) => candidate === operations.status)
      if (status === undefined) {
        this.forbidden(ctx, 'Invalid action request status')
      }
      if (!this.transitionAllowed(request, status, actor._id)) {
        this.forbidden(ctx, 'Action request status transition is not allowed for this party')
      }
      // Reopening asks the recipient again, so the same access rule as on creation applies.
      if (status === ActionRequestStatus.Pending) {
        const assignee = await this.findEmployee(ctx, request.assignee)
        if (!hasWorkspaceProjectAccess(space, assignee?.personUuid)) {
          this.forbidden(ctx, 'The assignee has no access to the issue project')
        }
      }
    }

    const updated = { ...request }
    TxProcessor.updateDoc2Doc(updated, tx)
    if (!validReminderSettings(updated)) this.forbidden(ctx, 'Invalid action request reminder settings')
    if (typeof operations.reminderRequestedOn === 'number') {
      const settings = resolveActionRequestReminderSettings(updated)
      if (
        updated.status !== ActionRequestStatus.Pending ||
        !settings.reminderEnabled ||
        getActionRequestReminderAttemptCount(updated) >= settings.reminderLimit
      ) {
        this.forbidden(ctx, 'This action request cannot send another reminder')
      }
    }
    current.set(request._id, updated)
  }

  private transitionAllowed (request: ActionRequest, status: ActionRequestStatus, actor: Ref<Person>): boolean {
    if (status === request.status) return false
    if (actor === request.assignee) {
      return request.status === ActionRequestStatus.Pending && status === ActionRequestStatus.Responded
    }
    if (actor !== request.requester) return false

    if (
      [ActionRequestStatus.Pending, ActionRequestStatus.Responded].includes(request.status) &&
      [ActionRequestStatus.Completed, ActionRequestStatus.Cancelled].includes(status)
    ) {
      return true
    }
    if (status !== ActionRequestStatus.Pending) return false
    return (
      request.status === ActionRequestStatus.Completed ||
      (request.status === ActionRequestStatus.Cancelled && request.cancelReason === 'manual')
    )
  }

  private async findRequest (
    ctx: MeasureContext<SessionData>,
    objectId: Ref<ActionRequest>
  ): Promise<ActionRequest | undefined> {
    return (
      await this.control.findAllUnfiltered<ActionRequest>(
        ctx,
        actionRequest.class.ActionRequest,
        { _id: objectId },
        { limit: 1 }
      )
    )[0]
  }

  private async findIssue (ctx: MeasureContext<SessionData>, objectId: Ref<Issue>): Promise<Issue | undefined> {
    return (await this.control.findAllUnfiltered<Issue>(ctx, tracker.class.Issue, { _id: objectId }, { limit: 1 }))[0]
  }

  private async findSpace (ctx: MeasureContext<SessionData>, objectId: Ref<Space>): Promise<Space | undefined> {
    return (await this.control.findAllUnfiltered<Space>(ctx, core.class.Space, { _id: objectId }, { limit: 1 }))[0]
  }

  private async findEmployee (ctx: MeasureContext<SessionData>, objectId: Ref<Person>): Promise<Employee | undefined> {
    return (
      await this.control.findAllUnfiltered<Employee>(
        ctx,
        contact.mixin.Employee,
        { _id: objectId as Ref<Employee> },
        { limit: 1 }
      )
    )[0]
  }

  private async personFor (ctx: MeasureContext<SessionData>, socialId: PersonId): Promise<Person | undefined> {
    const { account } = ctx.contextData
    if (!account.socialIds.includes(socialId)) {
      this.forbidden(ctx, 'The transaction author must belong to the authenticated account')
    }
    return (
      await this.control.findAllUnfiltered<Person>(
        ctx,
        contact.class.Person,
        { personUuid: account.uuid },
        { limit: 1 }
      )
    )[0]
  }

  private forbidden (ctx: MeasureContext<SessionData>, reason: string): never {
    ctx.warn('Action request rejected', { reason })
    throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
  }
}

export async function validateActionRequests (txes: TxCUD<Doc>[], control: TxValidatorControl): Promise<() => void> {
  return await new ActionRequestGuard(control).checkRequests(control.ctx, txes)
}

/** Kept apart from the request validator, which holds a lock and must see each transaction only once. */
export async function validateActionRequestCounters (txes: TxCUD<Doc>[], control: TxValidatorControl): Promise<void> {
  new ActionRequestGuard(control).checkCounters(control.ctx, txes)
}
