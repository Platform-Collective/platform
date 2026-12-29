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
  groupByArray,
  hasAccountRole,
  isId,
  type Class,
  type Doc,
  type Hierarchy,
  type Ref,
  type Space,
  type TxApplyResult,
  type TxCreateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import { TxPreWriteError } from '@hcengineering/middleware'
import { collectCreateWrites, type ClientSessionCtx, type Session } from '@hcengineering/server-core'
import { createHash } from 'crypto'
import { BulkReceipts } from './bulk-receipts'

export const BULK_BODY_LIMIT = 256 * 1024
const MAX_GROUPS = 32
const MAX_DOCUMENTS = 128
const RETENTION_MS = 300_000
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
}

type GroupResult =
  | { status: 'acknowledged', ids: Ref<Doc>[] }
  | { status: 'unknown', attemptedIds: Ref<Doc>[] }
  | { status: 'exists' | 'forbidden' | 'invalid' | 'not_attempted' }

export class BulkWriteError extends Error {
  constructor (
    readonly status: number,
    readonly code: string,
    readonly retryAfterMs?: number
  ) {
    super(code)
  }
}

// Whole seconds with jitter, so that both retry headers describe the same delay.
function capacityRetryAfter (waitMs: number): number {
  return Math.max(1, Math.ceil(waitMs / 1000 + Math.random())) * 1000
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
  return { groups }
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
  // A class has to opt in. The exclusions below stay as a second line of defence.
  if (hierarchy.classHierarchyMixin(item.class, core.mixin.BulkCreate)?.enabled !== true) return false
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

async function writableSpaces (
  ctx: ClientSessionCtx,
  session: Session,
  ids: Ref<Space>[]
): Promise<Map<Ref<Space>, Space>> {
  // The read goes through the session, so a space outside the read access of the account is not returned.
  const spaces = await session.findAllRaw(ctx, core.class.Space, { _id: { $in: ids } }, { limit: ids.length })
  const hierarchy = ctx.pipeline.context.hierarchy
  return new Map(
    spaces
      .filter((space) => !space.archived && !hierarchy.isDerived(space._class, core.class.SystemSpace))
      .map((space) => [space._id, space])
  )
}

/** Checks the space against the class of space that the opt-in of each document class requires. */
function fitsSpace (hierarchy: Hierarchy, group: BulkGroup, space: Space): boolean {
  return group.documents.every((item) => {
    const required = hierarchy.classHierarchyMixin(item.class, core.mixin.BulkCreate)?.spaceClass
    return required === undefined || hierarchy.isDerived(space._class, required)
  })
}

/**
 * Checks the parents that the opt-in of a class puts under control. A parent is the root, a document that the
 * same group creates before its child, or a stored document of the same space.
 */
async function parentsValid (ctx: ClientSessionCtx, group: BulkGroup): Promise<boolean> {
  const { hierarchy, lowLevelStorage } = ctx.pipeline.context
  const created = new Map<Ref<Doc>, Ref<Class<Doc>>>()
  const stored = new Map<Ref<Doc>, Ref<Class<Doc>>>()
  for (const item of group.documents) {
    const rule = hierarchy.classHierarchyMixin(item.class, core.mixin.BulkCreate)?.parent
    if (rule !== undefined) {
      const parent = item.attributes[rule.attribute]
      if (typeof parent !== 'string') return false
      if (parent !== rule.root) {
        const known = created.get(parent as Ref<Doc>)
        if (known === undefined) stored.set(parent as Ref<Doc>, rule.class)
        else if (!hierarchy.isDerived(known, rule.class)) return false
      }
    }
    if (item._id !== undefined) created.set(item._id, item.class)
  }
  if (stored.size === 0) return true
  if (lowLevelStorage === undefined) return false
  for (const [_class, parents] of groupByArray([...stored], ([, _class]) => _class)) {
    const ids = parents.map(([id]) => id)
    const docs = await lowLevelStorage.load(ctx.ctx, hierarchy.getDomain(_class), ids)
    const valid = docs.filter((doc) => doc.space === group.space && hierarchy.isDerived(doc._class, _class))
    if (valid.length !== ids.length) return false
  }
  return true
}

/** Reads documents through the session, which applies the read access of the account. */
async function readableIds (ctx: ClientSessionCtx, session: Session, docs: Doc[]): Promise<Set<Ref<Doc>>> {
  const result = new Set<Ref<Doc>>()
  for (const [_class, classDocs] of groupByArray(docs, (doc) => doc._class)) {
    const ids = classDocs.map((doc) => doc._id)
    const found = await session.findAllRaw(ctx, _class, { _id: { $in: ids } }, { limit: ids.length })
    for (const doc of found) result.add(doc._id)
  }
  return result
}

/**
 * Checks the IDs supplied for a group. An ID is unique within its storage domain for every class, so the
 * lookup goes to the storage of that domain. A stored ID is reported as existing only when the account can
 * read the document. A collision outside its read access gets the answer of an uncertain write instead, so
 * that the endpoint does not confirm whether such a document exists.
 * Returns undefined when the pipeline has no storage-level access.
 */
async function checkSuppliedIds (
  ctx: ClientSessionCtx,
  session: Session,
  group: BulkGroup,
  unknown: GroupResult
): Promise<GroupResult | undefined> {
  const storage = ctx.pipeline.context.lowLevelStorage
  if (storage === undefined) return undefined
  const hierarchy = ctx.pipeline.context.hierarchy
  const byDomain = groupByArray(group.documents, (item) =>
    item._id === undefined ? undefined : hierarchy.getDomain(item.class)
  )
  for (const [domain, items] of byDomain) {
    if (domain === undefined) continue
    const stored = await storage.load(
      ctx.ctx,
      domain,
      items.map((item) => item._id as Ref<Doc>)
    )
    if (stored.length === 0) continue
    if ((await readableIds(ctx, session, stored)).size > 0) return { status: 'exists' }
    return unknown
  }
  return undefined
}

/**
 * Checks that the documents the adapter confirmed are in storage. The confirmation ties each document to its
 * create transaction, so their content is not compared: a trigger may have changed a document since, and a
 * database may return a value in another form.
 */
async function allStored (ctx: ClientSessionCtx, items: Array<TxCreateDoc<Doc>>): Promise<boolean> {
  const storage = ctx.pipeline.context.lowLevelStorage
  if (storage === undefined) return false
  const hierarchy = ctx.pipeline.context.hierarchy
  const byDomain = groupByArray(items, (tx) => hierarchy.findDomain(tx.objectClass))
  for (const [domain, creates] of byDomain) {
    if (domain === undefined) return false
    const stored = await storage.load(
      ctx.ctx,
      domain,
      creates.map((tx) => tx.objectId)
    )
    const ids = new Set(stored.map((doc) => doc._id))
    if (!creates.every((tx) => ids.has(tx.objectId))) return false
  }
  return true
}

interface GroupExecution {
  result: GroupResult
  attempted: boolean
}

export class BulkWrite {
  private readonly receipts = new BulkReceipts<GroupResult[]>({
    total: MAX_RECEIPTS,
    perAccount: MAX_RECEIPTS_PER_ACCOUNT,
    retentionMs: RETENTION_MS
  })

  // Last turn of each workspace in the queue of check-and-submit turns.
  private readonly turns = new Map<WorkspaceUuid, Promise<void>>()

  /**
   * Runs the operation alone for its workspace: earlier turns finish first. The turn ends when the
   * operation settles, whether it resolves or rejects.
   */
  private async inTurn<T> (workspace: WorkspaceUuid, operation: () => Promise<T>): Promise<T> {
    const previous = this.turns.get(workspace) ?? Promise.resolve()
    let release: () => void = () => {}
    const turn = new Promise<void>((resolve) => {
      release = () => {
        if (this.turns.get(workspace) === turn) this.turns.delete(workspace)
        resolve()
      }
    })
    this.turns.set(workspace, turn)
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }

  /**
   * Checks one group and submits it as a single apply. Errors that escape show that a check before the
   * submission failed; the group was not submitted then.
   */
  private async executeGroup (
    ctx: ClientSessionCtx,
    session: Session,
    group: BulkGroup,
    factory: TxFactory
  ): Promise<GroupExecution> {
    if (!group.documents.every((item) => canCreate(ctx.pipeline.context.hierarchy, item))) {
      return { result: { status: 'invalid' }, attempted: false }
    }
    const allowed = await writableSpaces(ctx, session, [group.space])
    const space = allowed.get(group.space)
    if (space === undefined) return { result: { status: 'forbidden' }, attempted: false }
    if (!fitsSpace(ctx.pipeline.context.hierarchy, group, space)) {
      return { result: { status: 'invalid' }, attempted: false }
    }

    const txes = group.documents.map((item) =>
      factory.createTxCreateDoc(item.class, group.space, item.attributes, item._id)
    )
    const ids = txes.map((tx) => tx.objectId)
    const unknown: GroupResult = { status: 'unknown', attemptedIds: ids }
    // Checking the IDs and submitting the group is one turn, so no other bulk write comes in between.
    return await this.inTurn(session.workspace.uuid, async (): Promise<GroupExecution> => {
      const taken = await checkSuppliedIds(ctx, session, group, unknown)
      if (taken !== undefined) return { result: taken, attempted: false }
      if (!(await parentsValid(ctx, group))) return { result: { status: 'invalid' }, attempted: false }

      const apply = factory.createTxApplyIf(group.space, undefined, [], [], txes, undefined)
      try {
        const submission = await collectCreateWrites(txes, async () => {
          try {
            return await session.txRaw(ctx, apply)
          } catch (err) {
            if (err instanceof TxPreWriteError && err.txId === apply._id) return err
            throw err
          }
        })
        const { outcome, confirmed } = submission
        if (outcome instanceof TxPreWriteError) {
          return { result: { status: outcome.reason }, attempted: false }
        }
        const { result, broadcastPromise, asyncsPromise } = outcome
        const followUp = await Promise.allSettled([broadcastPromise, asyncsPromise])
        if (followUp.some((outcome) => outcome.status === 'rejected')) {
          return { result: unknown, attempted: true }
        }
        const applyResult = (Array.isArray(result) ? result[0] : result) as TxApplyResult | undefined
        if (applyResult?.success !== true) return { result: unknown, attempted: true }
        if (!confirmed || !(await allStored(ctx, txes))) {
          return { result: unknown, attempted: true }
        }
        return { result: { status: 'acknowledged', ids }, attempted: true }
      } catch (err) {
        ctx.ctx.error('Bulk write outcome unknown', { errorType: err instanceof Error ? err.name : typeof err })
        return { result: unknown, attempted: true }
      }
    })
  }

  async run (ctx: ClientSessionCtx, session: Session, key: string | undefined, body: Buffer): Promise<GroupResult[]> {
    const account = session.getRawAccount()
    if (!hasAccountRole(account, AccountRole.User) || session.token.grant !== undefined || session.isUpgradeClient()) {
      throw new BulkWriteError(403, 'forbidden')
    }
    if (!isReference(key)) throw new BulkWriteError(400, 'idempotency_key_required')
    if (body.length > BULK_BODY_LIMIT) throw new BulkWriteError(413, 'batch_too_large')

    const { groups } = parseBatch(body)
    const now = performance.now()
    // A key belongs to a workspace and an account; the receipt cap counts per account over all workspaces.
    const actor = account.uuid
    const receiptKey = JSON.stringify([session.workspace.uuid, key])
    const hash = createHash('sha256').update(body).digest('hex')
    const previous = this.receipts.find(actor, receiptKey, now)
    if (previous.state !== 'none') {
      if (previous.hash !== hash) throw new BulkWriteError(409, 'idempotency_key_conflict')
      if (previous.state === 'running') throw new BulkWriteError(429, 'batch_in_progress', 1000)
      const { results } = previous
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

    const waitMs = this.receipts.start(actor, receiptKey, hash, now)
    if (waitMs !== undefined) throw new BulkWriteError(429, 'receipt_capacity', capacityRetryAfter(waitMs))
    const factory = new TxFactory(account.primarySocialId)
    const results: GroupResult[] = []
    let retainReceipt = false
    let stopped = false
    for (const group of groups) {
      if (stopped) {
        results.push({ status: 'not_attempted' })
        continue
      }
      try {
        const { result, attempted } = await this.executeGroup(ctx, session, group, factory)
        results.push(result)
        if (result.status === 'acknowledged' || (result.status === 'unknown' && attempted)) {
          retainReceipt = true
        }
        stopped = result.status === 'unknown'
      } catch (err) {
        // Nothing of the group was submitted: a check before the submission failed.
        ctx.ctx.error('Bulk write group could not be checked', {
          errorType: err instanceof Error ? err.name : typeof err
        })
        results.push({ status: 'not_attempted' })
        stopped = true
      }
    }
    this.receipts.finish(actor, receiptKey, performance.now(), retainReceipt ? results : undefined)
    return results
  }
}
