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
  type Middleware,
  type PipelineContext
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
    return { domain, value: await this.readHistory(ctx as MeasureContext<SessionData>, params) }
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
    const createdOn = before?.issue.createdOn
    if (before === undefined || createdOn === undefined || !Number.isFinite(createdOn)) {
      return unsupported('unavailable')
    }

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

    // The public ambiguity status depends only on lifecycle markers visible to the caller.
    const creates = await this.provideFindAll(
      ctx,
      core.class.Tx,
      { _class: core.class.TxCreateDoc, objectId: issueId, objectClass: tracker.class.Issue },
      { limit: 2, projection: { _id: 1 } }
    )
    const removes = await this.provideFindAll(
      ctx,
      core.class.Tx,
      { _class: core.class.TxRemoveDoc, objectId: issueId, objectClass: tracker.class.Issue },
      { limit: 1, projection: { _id: 1 } }
    )
    const after = await this.readIssue(ctx, issueId as Ref<Issue>)
    if (after === undefined) return unsupported('unavailable')
    if (
      after.project._id !== before.project._id ||
      after.issue.createdOn !== before.issue.createdOn ||
      after.issue.createdBy !== before.issue.createdBy
    ) {
      return unsupported('changed')
    }
    if (creates.length > 1 || removes.length > 0) return unsupported('unavailable')
    return {
      events: page.docs.flatMap((tx) => extractIssueFieldEvents(tx)),
      ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {})
    }
  }
}
