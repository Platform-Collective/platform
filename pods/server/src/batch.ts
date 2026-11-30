// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  BATCH_LIMITS,
  DOMAIN_MODEL,
  DOMAIN_TX,
  SortingOrder,
  type BatchDocument,
  type Class,
  type Doc,
  type DocumentQuery,
  type Domain,
  type Hierarchy,
  type Projection,
  type Ref
} from '@hcengineering/core'
import {
  BatchAdmissionError,
  BatchError,
  executeBatch,
  isBatchIdentifier,
  isBatchRecord,
  registerBatchOperation,
  type BatchOperation,
  type BatchRegistry,
  type ClientSessionCtx,
  type Session
} from '@hcengineering/server-core'
import type { Request, Response } from 'express'
import type { OutgoingHttpHeaders } from 'http2'

import { readLimitedJson } from './utils'

const READ_OPERATIONS = ['core.findOne', 'core.findAll'] as const

export const READ_BATCH_CAPABILITY = {
  version: 1,
  operations: READ_OPERATIONS.map((name) => ({ name, modes: ['bestEffort'], classProfile: 'scalarProjection' })),
  limits: BATCH_LIMITS
}

const IDENTIFIER_FIELDS = new Set(['_id', '_class', 'space'])
const SCALAR_TYPES = new Set<string>([
  core.class.TypeString,
  core.class.TypeNumber,
  core.class.TypeBoolean,
  core.class.TypeTimestamp,
  core.class.TypeIdentifier
])

function isField (value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) &&
    value !== 'prototype'
  )
}

function createFindOperation (hierarchy: Hierarchy, list: boolean): BatchOperation {
  return {
    name: READ_OPERATIONS[list ? 1 : 0],
    prepare (input, { identifier, limits }) {
      if (
        !isBatchRecord(input) ||
        Object.keys(input).length !== (list ? 4 : 3) ||
        !isBatchIdentifier(input.class) ||
        !isBatchRecord(input.where) ||
        Object.keys(input.where).length !== 1 ||
        !Object.hasOwn(input.where, '_id') ||
        !Array.isArray(input.select) ||
        input.select.length === 0 ||
        input.select.length > 8 ||
        !input.select.every(isField) ||
        new Set(input.select).size !== input.select.length
      ) {
        throw new BatchError('invalidBatch')
      }
      const objectClass = input.class as Ref<Class<Doc>>
      const select: string[] = input.select
      const domain = findBatchDomain(hierarchy, objectClass)
      if (
        domain === undefined ||
        domain === DOMAIN_MODEL ||
        domain === DOMAIN_TX ||
        !hierarchy.isDerived(objectClass, core.class.Doc) ||
        !select.every((field) => canSelect(hierarchy, objectClass, field))
      ) {
        throw new BatchError('unsupportedOperationOrMode')
      }

      const limit = list ? input.limit : 1
      if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
        throw new BatchError('invalidBatch')
      }
      if (limit > limits.listRows) throw new BatchError('tooLarge')

      const filter: unknown = input.where._id
      const isIn = isBatchRecord(filter) && Object.hasOwn(filter, '$in')
      let items: unknown[] = [filter]
      if (isIn) {
        if (Object.keys(filter).length !== 1 || !Array.isArray(filter.$in) || filter.$in.length === 0) {
          throw new BatchError('invalidBatch')
        }
        items = filter.$in
      }
      if (items.length > limits.inValues) throw new BatchError('tooLarge')
      const identifiers = items.map(identifier)
      // Keep visibility fields available to middleware, then apply the requested public projection.
      const projection: Projection<Doc> = {
        _id: 1,
        _class: 1,
        space: 1,
        ...Object.fromEntries(select.map((field) => [field, 1]))
      }

      return {
        rows: Math.min(limit, items.length),
        work: (list ? 1 + limit : 1) + (isIn ? items.length - 1 : 0),
        reference (path) {
          const field = path[list ? 2 : 1]
          if (typeof field !== 'string' || !IDENTIFIER_FIELDS.has(field) || !select.includes(field)) return
          if (!list && path.length === 2 && path[0] === 'doc') {
            return (value) => ('doc' in value ? value.doc?.[field] : undefined)
          }
          const row = path[1]
          if (list && path.length === 3 && path[0] === 'docs' && typeof row === 'number' && row < limit) {
            return (value) => ('docs' in value ? value.docs[row]?.[field] : undefined)
          }
        },
        resolve (values) {
          const ids = identifiers.map((resolve) => resolve(values) as Ref<Doc>)
          const where: DocumentQuery<Doc> = { _id: isIn ? { $in: ids } : ids[0] }
          return {
            args: { class: objectClass, where, select, limit },
            async execute ({ findAll, signal }) {
              // Keep inclusion predicates set-valued when the visibility pipeline intersects them with allowed IDs.
              const uniqueIds = [...new Set(ids)]
              const query: DocumentQuery<Doc> = { _id: uniqueIds.length === 1 ? uniqueIds[0] : { $in: uniqueIds } }
              const result = await findAll(objectClass, query, {
                limit: Math.min(limit, uniqueIds.length),
                sort: { _id: SortingOrder.Ascending },
                projection
              })
              signal.throwIfAborted()
              const docs: BatchDocument[] = []
              let projectedBytes = 0
              for (const doc of result.slice(0, limit)) {
                const entries = select.flatMap<[string, BatchDocument[string]]>((field) => {
                  if (!Object.hasOwn(doc, field)) return []
                  const value: unknown = doc[field as keyof Doc]
                  if (
                    value === null ||
                    typeof value === 'boolean' ||
                    (typeof value === 'number' && Number.isFinite(value)) ||
                    typeof value === 'string'
                  ) {
                    if (typeof value === 'string' && Buffer.byteLength(value) > limits.outputBytes) {
                      throw new BatchError('budgetExceeded')
                    }
                    return [[field, value]]
                  }
                  return []
                })
                const projected = Object.fromEntries(entries)
                projectedBytes += Buffer.byteLength(JSON.stringify(projected))
                if (projectedBytes > limits.outputBytes) throw new BatchError('budgetExceeded')
                docs.push(projected)
              }
              return list ? { docs } : { doc: docs[0] ?? null }
            }
          }
        }
      }
    }
  }
}

function findBatchDomain (hierarchy: Hierarchy, objectClass: Ref<Class<Doc>>): Domain | undefined {
  const seen = new Set<string>()
  let current = hierarchy.findClass(objectClass)
  while (current !== undefined && !seen.has(current._id) && seen.size < 128) {
    if (current.domain !== undefined) return current.domain
    seen.add(current._id)
    current = current.extends === undefined ? undefined : hierarchy.findClass(current.extends)
  }
}

function canSelect (hierarchy: Hierarchy, objectClass: Ref<Class<Doc>>, field: string): boolean {
  if (IDENTIFIER_FIELDS.has(field)) return true
  const attribute = hierarchy.findAttribute(objectClass, field)
  return attribute !== undefined && attribute.hidden !== true && SCALAR_TYPES.has(attribute.type._class)
}

export type BatchRegistryFactory = (hierarchy: Hierarchy) => BatchRegistry

export function createBatchRegistry (hierarchy: Hierarchy): Map<string, BatchOperation> {
  const operations = new Map<string, BatchOperation>()
  registerBatchOperation(operations, createFindOperation(hierarchy, false))
  registerBatchOperation(operations, createFindOperation(hierarchy, true))
  return operations
}

export function sendBatchJson (res: Response, status: number, payload: object, headers: OutgoingHttpHeaders = {}): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  })
  res.end(body)
}

interface WorkWindow {
  expires: number
  work: number
}

const MAX_WORK_WINDOWS = 4096

export function createBatchHandler (
  createRegistry: BatchRegistryFactory
): (
  req: Request,
  res: Response,
  ctx: ClientSessionCtx,
  session: Session,
  headers: OutgoingHttpHeaders,
  deadline: AbortSignal,
  deadlineAt: number
) => Promise<void> {
  const registries = new WeakMap<Hierarchy, BatchRegistry>()
  const active = new Map<string, number>()
  const workWindows = new Map<string, WorkWindow>()
  let total = 0

  function admitWork (key: string, work: number): void {
    const now = Math.floor(performance.now())
    for (const [key, window] of workWindows) {
      if (window.expires > now) break
      workWindows.delete(key)
    }
    const window = workWindows.get(key)
    if (window !== undefined) {
      if (window.work + work > BATCH_LIMITS.workPerAccountWorkspace) {
        throw new BatchAdmissionError(window.expires - now)
      }
      window.work += work
    } else {
      if (workWindows.size >= MAX_WORK_WINDOWS) {
        throw new BatchAdmissionError(BATCH_LIMITS.workWindowMs)
      }
      workWindows.set(key, { expires: now + BATCH_LIMITS.workWindowMs, work })
    }
  }

  return async (req, res, ctx, session, headers, deadline, deadlineAt) => {
    if (session.getRawAccount().role === AccountRole.DocGuest || session.token.grant != null) {
      sendBatchJson(res, 403, { error: { code: 'forbidden' } }, { Connection: 'close' })
      return
    }
    const actor = session.getUser()
    const count = active.get(actor) ?? 0
    if (total >= BATCH_LIMITS.activeTotal || count >= BATCH_LIMITS.activePerAccount) {
      sendBatchJson(res, 429, { error: { code: 'rejected' } }, { ...headers, 'Retry-After': '1', Connection: 'close' })
      return
    }
    active.set(actor, count + 1)
    total++
    const disconnected = new AbortController()
    const onClose = (): void => {
      disconnected.abort()
    }
    res.once('close', onClose)
    const signals = [deadline, disconnected.signal]
    let physicalDeadline = deadlineAt
    if (session.token.exp !== undefined) {
      const remainingMs = session.token.exp * 1000 - Date.now()
      physicalDeadline = Math.min(physicalDeadline, performance.now() + remainingMs)
      if (remainingMs <= BATCH_LIMITS.durationMs) {
        signals.push(remainingMs > 0 ? AbortSignal.timeout(Math.ceil(remainingMs)) : AbortSignal.abort())
      }
    }
    const signal = AbortSignal.any(signals)
    let pending: Promise<unknown> | undefined

    try {
      if (req.headers['content-encoding'] != null && req.headers['content-encoding'] !== 'identity') {
        throw new BatchError('invalidBatch')
      }
      const input = await readLimitedJson(req, BATCH_LIMITS.inputBytes, signal)
      const { hierarchy, workspace } = ctx.pipeline.context
      let registry = registries.get(hierarchy)
      if (registry === undefined) {
        registry = createRegistry(hierarchy)
        registries.set(hierarchy, registry)
      }
      const result = await executeBatch(session, ctx, input, {
        registry,
        signal,
        deadlineAt: physicalDeadline,
        admitWork: (work) => {
          admitWork(`${actor}/${workspace.uuid}`, work)
        },
        onInterrupted: (read) => {
          pending = read
        }
      })
      if (!res.destroyed && !disconnected.signal.aborted) sendBatchJson(res, 200, result, headers)
    } catch (err) {
      if (res.destroyed || disconnected.signal.aborted || res.headersSent) return
      if (err instanceof BatchAdmissionError) {
        sendBatchJson(
          res,
          429,
          { error: { code: 'rejected' } },
          {
            ...headers,
            'Retry-After': String(Math.ceil(err.retryAfterMs / 1000)),
            'Retry-After-ms': String(Math.ceil(err.retryAfterMs)),
            Connection: 'close'
          }
        )
      } else if (err instanceof BatchError) {
        const code = err.code
        const status = { invalidBatch: 400, tooLarge: 413, unsupportedOperationOrMode: 422, budgetExceeded: 422 }[code]
        sendBatchJson(res, status, { error: { code, step: err.step } }, { ...headers, Connection: 'close' })
      } else {
        throw err
      }
    } finally {
      res.off('close', onClose)
      // Keep the workspace and concurrency slot occupied until an interrupted adapter read settles.
      await pending?.catch(() => {})
      total--
      const count = active.get(actor) ?? 1
      if (count <= 1) active.delete(actor)
      else active.set(actor, count - 1)
    }
  }
}
