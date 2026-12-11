// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  ClassifierKind,
  DOMAIN_CONFIGURATION,
  DOMAIN_MODEL,
  DOMAIN_MODEL_TX,
  DOMAIN_SPACE,
  DOMAIN_TX,
  TxFactory,
  hasAccountRole,
  isId,
  type Class,
  type Doc,
  type Hierarchy,
  type Ref,
  type Space,
  type TxApplyResult
} from '@hcengineering/core'
import platform, { PlatformError } from '@hcengineering/platform'
import type { ClientSessionCtx, Session } from '@hcengineering/server-core'
import { createHash } from 'crypto'

export const BULK_BODY_LIMIT = 256 * 1024
const MAX_GROUPS = 32
const MAX_DOCUMENTS = 128
const WINDOW_MS = 30_000
const BUDGET = 512
const RETENTION_MS = 300_000
const MAX_ACCOUNTS = 1024
const MAX_RECEIPTS = 1024
const MAX_RECEIPTS_PER_ACCOUNT = 16

interface BulkDocument {
  _id?: Ref<Doc>
  class: Ref<Class<Doc>>
  attributes: Record<string, unknown>
}

interface BulkGroup {
  space: Ref<Space>
  documents: BulkDocument[]
}

interface Batch {
  groups: BulkGroup[]
  cost: number
}

type GroupResult =
  | { status: 'acknowledged', ids: Ref<Doc>[] }
  | { status: 'unknown', attemptedIds: Ref<Doc>[] }
  | { status: 'exists' | 'forbidden' | 'invalid' | 'not_attempted' }

interface Receipt {
  actor: string
  hash: string
  expires: number
  results?: GroupResult[]
}

interface Budget {
  expires: number
  spent: number
  active: boolean
}

export class BulkWriteError extends Error {
  constructor (
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number
  ) {
    super(code)
  }
}

function capacityRetryAfter (expiries: number[], now: number): number {
  const finite = expiries.filter(Number.isFinite)
  const earliest = finite.length > 0 ? Math.min(...finite) : now + 1000
  return Math.max(1, Math.ceil((earliest - now) / 1000 + Math.random()))
}

function record (value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isReference (value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 && !/[^A-Za-z0-9_.:@-]/.test(value)
}

function isSafeValue (value: unknown, depth = 0): boolean {
  if (depth > 20) return false
  if (Array.isArray(value)) return value.every((item) => isSafeValue(item, depth + 1))
  if (record(value)) {
    return Object.entries(value).every(([key, child]) => {
      return (
        !key.startsWith('$') &&
        !key.includes('.') &&
        !key.includes('\0') &&
        !['__proto__', 'constructor', 'prototype'].includes(key) &&
        isSafeValue(child, depth + 1)
      )
    })
  }
  return typeof value !== 'number' || Number.isFinite(value)
}

function parseBatch (body: Buffer): Batch {
  let payload: unknown
  try {
    payload = JSON.parse(body.toString('utf8'))
  } catch {
    throw new BulkWriteError(400, 'invalid_json')
  }
  if (!record(payload) || Object.keys(payload).length !== 1 || !Array.isArray(payload.groups)) {
    throw new BulkWriteError(400, 'invalid_batch')
  }
  if (payload.groups.length === 0 || payload.groups.length > MAX_GROUPS) {
    throw new BulkWriteError(400, 'invalid_batch')
  }

  let count = 0
  const suppliedIds = new Set<string>()
  const groups = payload.groups.map((group: unknown): BulkGroup => {
    if (
      !record(group) ||
      Object.keys(group).length !== 2 ||
      !isReference(group.space) ||
      !Array.isArray(group.documents) ||
      group.documents.length === 0
    ) {
      throw new BulkWriteError(400, 'invalid_batch')
    }
    count += group.documents.length
    if (count > MAX_DOCUMENTS) throw new BulkWriteError(400, 'invalid_batch')

    const documents = group.documents.map((item: unknown): BulkDocument => {
      if (!record(item)) throw new BulkWriteError(400, 'invalid_batch')
      const hasId = Object.hasOwn(item, '_id')
      if (
        Object.keys(item).length !== (hasId ? 3 : 2) ||
        (hasId && !isId(item._id)) ||
        !isReference(item.class) ||
        !record(item.attributes) ||
        !isSafeValue(item.attributes)
      ) {
        throw new BulkWriteError(400, 'invalid_batch')
      }
      const id = hasId ? (item._id as Ref<Doc>) : undefined
      if (id !== undefined) {
        if (suppliedIds.has(id)) throw new BulkWriteError(400, 'invalid_batch')
        suppliedIds.add(id)
      }
      return {
        ...(id !== undefined ? { _id: id } : {}),
        class: item.class as Ref<Class<Doc>>,
        attributes: item.attributes
      }
    })
    return { space: group.space as Ref<Space>, documents }
  })
  return { groups, cost: 1 + groups.length + count + Math.ceil(body.length / 8192) }
}

const DOCUMENT_FIELDS = new Set([
  'space',
  'createdBy',
  'createdOn',
  'modifiedBy',
  'modifiedOn',
  'attachedTo',
  'attachedToClass',
  'collection'
])

function canCreate (hierarchy: Hierarchy, item: BulkDocument): boolean {
  if (hierarchy.findClass(item.class)?.kind !== ClassifierKind.CLASS) return false
  if (
    !hierarchy.isDerived(item.class, core.class.Doc) ||
    hierarchy.isDerived(item.class, core.class.Space) ||
    hierarchy.isDerived(item.class, core.class.AttachedDoc) ||
    hierarchy.isDerived(item.class, core.class.Blob)
  ) {
    return false
  }
  const domain = hierarchy.findDomain(item.class)
  if (
    domain === undefined ||
    domain === DOMAIN_CONFIGURATION ||
    domain === DOMAIN_MODEL ||
    domain === DOMAIN_MODEL_TX ||
    domain === DOMAIN_SPACE ||
    domain === DOMAIN_TX
  ) {
    return false
  }
  const attributes = hierarchy.getAllAttributes(item.class)
  return Object.keys(item.attributes).every((field) => {
    const attr = attributes.get(field)
    return (
      !DOCUMENT_FIELDS.has(field) &&
      !field.startsWith('_') &&
      attr !== undefined &&
      attr.readonly !== true &&
      attr.automationOnly !== true
    )
  })
}

async function writableSpaces (ctx: ClientSessionCtx, session: Session, ids: Ref<Space>[]): Promise<Set<Ref<Space>>> {
  const spaces = await session.findAllRaw(ctx, core.class.Space, { _id: { $in: ids } }, { limit: ids.length })
  const hierarchy = ctx.pipeline.context.hierarchy
  return new Set(
    spaces
      .filter((space) => !space.archived && !hierarchy.isDerived(space._class, core.class.SystemSpace))
      .map((space) => space._id)
  )
}

async function executeGroup (
  ctx: ClientSessionCtx,
  session: Session,
  group: BulkGroup,
  factory: TxFactory
): Promise<GroupResult> {
  if (!group.documents.every((item) => canCreate(ctx.pipeline.context.hierarchy, item))) {
    return { status: 'invalid' }
  }

  const txes = group.documents.map((item) =>
    factory.createTxCreateDoc(item.class, group.space, item.attributes, item._id)
  )
  const ids = txes.map((tx) => tx.objectId)
  const notMatch = group.documents.flatMap((item) =>
    item._id === undefined ? [] : [{ _class: item.class, query: { _id: item._id } }]
  )
  const apply = factory.createTxApplyIf(group.space, 'bulk-write', [], notMatch, txes, undefined)
  try {
    const { result, broadcastPromise, asyncsPromise } = await session.txRaw(ctx, apply)
    const followUp = await Promise.allSettled([broadcastPromise, asyncsPromise])
    if (followUp.some((outcome) => outcome.status === 'rejected')) {
      return { status: 'unknown', attemptedIds: ids }
    }
    const applyResult = result as TxApplyResult
    if (applyResult.success === false && notMatch.length > 0) return { status: 'exists' }
    if (applyResult.success !== true) return { status: 'unknown', attemptedIds: ids }
    return { status: 'acknowledged', ids }
  } catch (err) {
    if (err instanceof PlatformError) {
      if (err.status.code === platform.status.Forbidden) return { status: 'forbidden' }
      if (err.status.code === platform.status.BadRequest) return { status: 'invalid' }
    }
    ctx.ctx.error('Bulk write outcome unknown', { errorType: err instanceof Error ? err.name : typeof err })
    return { status: 'unknown', attemptedIds: ids }
  }
}

export class BulkWrite {
  private readonly budgets = new Map<string, Budget>()
  private readonly receipts = new Map<string, Receipt>()

  async run (ctx: ClientSessionCtx, session: Session, key: string | undefined, body: Buffer): Promise<GroupResult[]> {
    const account = session.getRawAccount()
    if (!hasAccountRole(account, AccountRole.User) || session.token.grant !== undefined || session.isUpgradeClient()) {
      throw new BulkWriteError(403, 'forbidden')
    }
    if (!isReference(key)) throw new BulkWriteError(400, 'idempotency_key_required')
    if (body.length > BULK_BODY_LIMIT) throw new BulkWriteError(413, 'batch_too_large')

    const { groups, cost } = parseBatch(body)
    const now = performance.now()
    const actor = JSON.stringify([session.workspace.uuid, session.getUser()])
    const receiptKey = JSON.stringify([actor, key])
    const hash = createHash('sha256').update(body).digest('hex')
    const budget = this.charge(actor, cost, now)
    budget.active = true
    try {
      const previous = this.receipts.get(receiptKey)
      if (previous !== undefined && previous.expires > now) {
        if (previous.hash !== hash) throw new BulkWriteError(409, 'idempotency_key_conflict')
        const results = previous.results
        if (results === undefined) throw new BulkWriteError(429, 'batch_in_progress', 1)
        const spaces = groups
          .filter((_, index) => {
            const result = results[index]
            return result.status === 'acknowledged' || (result.status === 'unknown' && result.attemptedIds.length > 0)
          })
          .map((group) => group.space)
        if (spaces.length > 0) {
          const ids = [...new Set(spaces)]
          const allowed = await writableSpaces(ctx, session, ids)
          if (ids.some((space) => !allowed.has(space))) throw new BulkWriteError(403, 'forbidden')
        }
        return results
      }

      for (const [id, entry] of this.receipts) {
        if (entry.expires <= now && entry.results !== undefined) this.receipts.delete(id)
      }
      const accountReceipts = [...this.receipts.values()].filter((entry) => entry.actor === actor)
      if (accountReceipts.length >= MAX_RECEIPTS_PER_ACCOUNT || this.receipts.size >= MAX_RECEIPTS) {
        const limited = accountReceipts.length >= MAX_RECEIPTS_PER_ACCOUNT ? accountReceipts : [...this.receipts.values()]
        const retryAfter = capacityRetryAfter(limited.map((entry) => entry.expires), now)
        throw new BulkWriteError(429, 'receipt_capacity', retryAfter)
      }
      const receipt: Receipt = { actor, hash, expires: Number.POSITIVE_INFINITY }
      this.receipts.set(receiptKey, receipt)
      const factory = new TxFactory(account.primarySocialId)
      const results: GroupResult[] = []
      let stopped = false
      try {
        for (const group of groups) {
          if (stopped) {
            results.push({ status: 'not_attempted' })
            continue
          }
          const allowed = await writableSpaces(ctx, session, [group.space])
          const result: GroupResult = allowed.has(group.space)
            ? await executeGroup(ctx, session, group, factory)
            : { status: 'forbidden' }
          results.push(result)
          stopped = result.status === 'unknown'
        }
      } catch (err) {
        ctx.ctx.error('Bulk write group could not be checked', {
          errorType: err instanceof Error ? err.name : typeof err
        })
        results.push({ status: 'unknown', attemptedIds: [] })
        while (results.length < groups.length) results.push({ status: 'not_attempted' })
      }
      if (results.some((result) => result.status === 'acknowledged' || result.status === 'unknown')) {
        receipt.results = results
        receipt.expires = performance.now() + RETENTION_MS
      } else {
        this.receipts.delete(receiptKey)
      }
      return results
    } finally {
      budget.active = false
    }
  }

  private charge (actor: string, cost: number, now: number): Budget {
    let budget = this.budgets.get(actor)
    if (budget?.active === true) throw new BulkWriteError(429, 'batch_in_progress', 1)
    if (budget === undefined || budget.expires <= now) {
      if (budget === undefined && this.budgets.size >= MAX_ACCOUNTS) {
        for (const [id, entry] of this.budgets) {
          if (!entry.active && entry.expires <= now) this.budgets.delete(id)
        }
        if (this.budgets.size >= MAX_ACCOUNTS) {
          const expiries = [...this.budgets.values()].map((entry) => entry.expires)
          throw new BulkWriteError(429, 'budget_capacity', capacityRetryAfter(expiries, now))
        }
      }
      budget = { expires: now + WINDOW_MS, spent: 0, active: false }
      this.budgets.set(actor, budget)
    }
    if (budget.spent + cost > BUDGET) {
      throw new BulkWriteError(429, 'batch_budget_exhausted', Math.ceil((budget.expires - now) / 1000))
    }
    budget.spent += cost
    return budget
  }
}
