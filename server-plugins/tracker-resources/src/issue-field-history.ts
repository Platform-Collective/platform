// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  type DocumentQuery,
  type DomainParams,
  type DomainResult,
  type MeasureContext,
  type OperationDomain,
  type Ref,
  type SessionData,
  SortingOrder,
  type Tx,
  type TxUpdateDoc
} from '@hcengineering/core'
import {
  BaseMiddleware,
  badPageRequest,
  findPage,
  getDatabaseReadControl,
  type Middleware,
  type PipelineContext,
  withDatabaseReadControl
} from '@hcengineering/server-core'
import tracker, {
  type Issue,
  type IssueFieldHistoryEvent,
  type IssueFieldHistoryField,
  type IssueFieldHistoryResult,
  type IssueFieldHistoryUnsupported,
  issueFieldHistoryDomain,
  issueFieldHistoryFields,
  type Project
} from '@hcengineering/tracker'

const HISTORY_READ_TIMEOUT_MS = 30_000

function hasOwn (value: unknown, field: string): boolean {
  return value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, field)
}

function validCurrent (field: IssueFieldHistoryField, value: unknown): value is number | null {
  if (value === null) return field === 'startDate' || field === 'dueDate'
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  return field !== 'priority' || (Number.isInteger(value) && value >= 0 && value <= 4)
}

export function extractIssueFieldEvents (tx: Tx): IssueFieldHistoryEvent[] {
  if (tx._class !== core.class.TxUpdateDoc) return []
  const operations = (tx as TxUpdateDoc<Issue>).operations as Record<string, unknown>
  const events: IssueFieldHistoryEvent[] = []
  for (const field of issueFieldHistoryFields) {
    const direct = hasOwn(operations, field)
    const set = hasOwn(operations.$set, field)
    const unset = hasOwn(operations.$unset, field)
    const increment = hasOwn(operations.$inc, field)
    const other = Object.entries(operations).some(
      ([operator, value]) =>
        operator.startsWith('$') && !['$set', '$unset', '$inc'].includes(operator) && hasOwn(value, field)
    )
    const kinds = [direct, set, unset, increment, other].filter(Boolean).length
    if (kinds === 0) continue
    const base = { tx: tx._id, modifiedOn: tx.modifiedOn, modifiedBy: tx.modifiedBy, field }
    if (kinds !== 1 || other) {
      events.push({ ...base, unknown: true })
    } else if (unset) {
      events.push({ ...base, current: null })
    } else if (increment) {
      const delta = (operations.$inc as Record<string, unknown>)[field]
      events.push(typeof delta === 'number' && Number.isFinite(delta) ? { ...base, delta } : { ...base, unknown: true })
    } else {
      const current = direct ? operations[field] : (operations.$set as Record<string, unknown>)[field]
      events.push(validCurrent(field, current) ? { ...base, current } : { ...base, unknown: true })
    }
  }
  return events
}

function leavesSpace (tx: Tx, objectSpace: Ref<Project>): boolean {
  if (tx._class === core.class.TxRemoveDoc) return true
  if (tx._class !== core.class.TxUpdateDoc) return false
  const operations = (tx as TxUpdateDoc<Issue>).operations as Record<string, unknown>
  return (
    (hasOwn(operations, 'space') && operations.space !== objectSpace) ||
    Object.entries(operations).some(
      ([operator, value]) =>
        operator.startsWith('$') && hasOwn(value, 'space') && (value as Record<string, unknown>).space !== objectSpace
    )
  )
}

function unsupported (reason: IssueFieldHistoryUnsupported): IssueFieldHistoryResult {
  return { events: [], unsupported: reason }
}

export class IssueFieldHistoryMiddleware extends BaseMiddleware implements Middleware {
  private constructor (context: PipelineContext, next?: Middleware) {
    super(context, next)
  }

  static async create (_ctx: MeasureContext, context: PipelineContext, next?: Middleware): Promise<Middleware> {
    return new IssueFieldHistoryMiddleware(context, next)
  }

  override async domainRequest (
    ctx: MeasureContext,
    domain: OperationDomain,
    params: DomainParams
  ): Promise<DomainResult> {
    if (domain !== issueFieldHistoryDomain) return await this.provideDomainRequest(ctx, domain, params)
    const readHistory = async (): Promise<IssueFieldHistoryResult> =>
      await this.readHistory(ctx as MeasureContext<SessionData>, params)
    if (getDatabaseReadControl() !== undefined) return { domain, value: await readHistory() }

    const deadline = performance.now() + HISTORY_READ_TIMEOUT_MS
    const signal = AbortSignal.timeout(HISTORY_READ_TIMEOUT_MS)
    const timeout = (): never => {
      throw new Error('Issue field history read timed out')
    }
    const value = await withDatabaseReadControl(
      {
        signal,
        takeAttempt: () => {
          const remaining = Math.floor(deadline - performance.now())
          return signal.aborted || remaining < 1 ? timeout() : remaining
        },
        timeout
      },
      readHistory
    )
    if (signal.aborted) timeout()
    return { domain, value }
  }

  private async readIssue (
    ctx: MeasureContext<SessionData>,
    issueId: Ref<Issue>
  ): Promise<{ issue: Issue, project: Project } | undefined> {
    const issue = (await this.provideFindAll(ctx, tracker.class.Issue, { _id: issueId }, { limit: 1 }))[0]
    if (issue === undefined) return undefined
    const project = (await this.provideFindAll(ctx, tracker.class.Project, { _id: issue.space }, { limit: 1 }))[0]
    return project === undefined ? undefined : { issue, project }
  }

  private async hasAmbiguousHistory (
    ctx: MeasureContext<SessionData>,
    query: DocumentQuery<Tx>,
    objectSpace: Ref<Project>
  ): Promise<boolean> {
    let creates = 0
    let cursor: string | undefined
    const read = getDatabaseReadControl()
    do {
      if (read?.signal.aborted === true) read.timeout()
      // Scan by transaction ID. Marker detection does not depend on chronological order.
      const markerProjection = { _id: 1, _class: 1, operations: 1 } as const
      const page = await findPage(
        core.class.Tx,
        query,
        { limit: 100, cursor, projection: markerProjection },
        async (pagination, sort, projection, limit) =>
          await this.provideFindAll(ctx, core.class.Tx, query, { pagination, sort, projection, limit })
      )
      for (const tx of page.docs) {
        if (leavesSpace(tx, objectSpace)) return true
        if (tx._class === core.class.TxCreateDoc && ++creates > 1) return true
      }
      cursor = page.nextCursor
    } while (cursor !== undefined)
    return false
  }

  private async readHistory (ctx: MeasureContext<SessionData>, params: DomainParams): Promise<IssueFieldHistoryResult> {
    const { issueId, limit = 100, cursor } = params
    if (
      typeof issueId !== 'string' ||
      issueId.length === 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (cursor !== undefined && typeof cursor !== 'string')
    ) {
      throw badPageRequest()
    }
    if (ctx.contextData.account.role === AccountRole.DocGuest) return unsupported('unavailable')
    const before = await this.readIssue(ctx, issueId as Ref<Issue>)
    if (before === undefined) return unsupported('unavailable')

    const query: DocumentQuery<Tx> = {
      objectId: issueId,
      objectClass: tracker.class.Issue,
      objectSpace: before.project._id
    }
    const page = await findPage(
      core.class.Tx,
      query,
      { limit, cursor, sort: { modifiedOn: SortingOrder.Descending, _id: SortingOrder.Descending } },
      async (pagination, sort, projection, fetchLimit) =>
        await this.provideFindAll(ctx, core.class.Tx, query, { pagination, sort, projection, limit: fetchLimit })
    )

    const ambiguous = await this.hasAmbiguousHistory(ctx, query, before.project._id)
    const after = await this.readIssue(ctx, issueId as Ref<Issue>)
    if (after === undefined) return unsupported('unavailable')
    if (
      after.project._id !== before.project._id ||
      !Object.is(after.issue.createdOn, before.issue.createdOn) ||
      after.issue.createdBy !== before.issue.createdBy
    ) {
      return unsupported('changed')
    }
    if (ambiguous) return unsupported('unavailable')
    return {
      events: page.docs.flatMap((tx) => extractIssueFieldEvents(tx)),
      ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {})
    }
  }
}
