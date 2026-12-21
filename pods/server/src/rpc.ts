import { getClient as getAccountClientRaw, type AccountClient } from '@hcengineering/account-client'
import contact, {
  AvatarType,
  combineName,
  type Person,
  type SocialIdentity,
  type SocialIdentityRef
} from '@hcengineering/contact'
import core, {
  BATCH_LIMITS,
  buildSocialIdString,
  generateId,
  pickPrimarySocialId,
  systemAccountUuid,
  TxFactory,
  TxOperations,
  TxProcessor,
  type AttachedData,
  type Class,
  type Data,
  type Doc,
  type DocumentUpdate,
  type MeasureContext,
  type Mixin,
  type MixinData,
  type MixinUpdate,
  type OperationDomain,
  type PersonId,
  type Ref,
  type SearchOptions,
  type SearchQuery,
  type Space,
  type Timestamp,
  type TxCUD,
  type TxDomainEvent,
  type SocialIdType,
  AccountRole
} from '@hcengineering/core'
import { rpcJSONReplacer, type RateLimitInfo } from '@hcengineering/rpc'
import {
  wrapPipeline,
  type ClientSessionCtx,
  type ConnectionSocket,
  type Session,
  type SessionManager
} from '@hcengineering/server-core'
import { setApiTokenRevocationChecker, verifyToken, type Token } from '@hcengineering/server-token'

import { createHash } from 'crypto'
import { raw, type Express, type Response as ExpressResponse, type Request } from 'express'
import type { OutgoingHttpHeaders } from 'http2'
import { compress } from 'snappy'
import { promisify } from 'util'
import { gzip } from 'zlib'
import {
  createBatchHandler,
  createBatchRegistry,
  READ_BATCH_CAPABILITY,
  sendBatchJson,
  type BatchRegistryFactory
} from './batch'
import { BULK_BODY_LIMIT, BulkWrite, BulkWriteError } from './bulk-write'
import { retrieveJson } from './utils'

import platform, { PlatformError, unknownError } from '@hcengineering/platform'

export const COMMUNICATION_DOMAIN = 'communication' as OperationDomain
interface RPCClientInfo {
  client: ConnectionSocket
  session: Session
  workspaceId: string
  context: MeasureContext
}

const gzipAsync = promisify(gzip)

const keepAliveOptions = {
  'keep-alive': 'timeout=5, max=1000',
  Connection: 'keep-alive'
}

const sendError = (res: ExpressResponse, code: number, data: any): void => {
  res.writeHead(code, {
    ...keepAliveOptions,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache'
  })
  res.end(JSON.stringify(data))
}

function parseBearerToken (authorization: string | undefined): string | undefined {
  return /^Bearer +(\S+)$/i.exec(authorization ?? '')?.[1]
}

// Both headers describe the same delay. Every 429 of this file sends them as a pair.
function retryAfterHeaders (retryAfterMs: number): OutgoingHttpHeaders {
  return {
    'Retry-After': `${Math.max(Math.round(retryAfterMs / 1000), 1)}`,
    'Retry-After-ms': `${retryAfterMs}`
  }
}

function rateLimitToHeaders (rateLimit?: RateLimitInfo): OutgoingHttpHeaders {
  if (rateLimit === undefined) {
    return {}
  }
  const { remaining, limit, reset, retryAfter } = rateLimit
  return {
    ...retryAfterHeaders(retryAfter ?? 1000),
    'X-RateLimit-Limit': `${limit}`,
    'X-RateLimit-Remaining': `${remaining}`,
    'X-RateLimit-Reset': `${reset}`
  }
}

async function sendJson (
  req: Request,
  res: ExpressResponse,
  result: any,
  extraHeaders?: OutgoingHttpHeaders
): Promise<void> {
  // Calculate ETag
  let body: Buffer = Buffer.from(JSON.stringify(result, rpcJSONReplacer), 'utf8')

  const etag = createHash('sha256').update(body).digest('hex')
  const headers: OutgoingHttpHeaders = {
    ...(extraHeaders ?? {}),
    ...keepAliveOptions,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    ETag: etag
  }

  // Check if the ETag matches
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers)
    res.end()
    return
  }

  const contentEncodings: string[] =
    typeof req.headers['accept-encoding'] === 'string'
      ? req.headers['accept-encoding'].split(',').map((it) => it.trim())
      : (req.headers['accept-encoding'] ?? [])
  for (const contentEncoding of contentEncodings) {
    let done = false
    switch (contentEncoding) {
      case 'snappy':
        headers['content-encoding'] = 'snappy'
        body = await compress(body)
        done = true
        break
      case 'gzip':
        headers['content-encoding'] = 'gzip'
        body = await gzipAsync(body)
        done = true
        break
    }
    if (done) {
      break
    }
  }
  headers['content-length'] = body.length
  res.writeHead(200, headers)
  res.end(body)
}

export function registerRPC (
  app: Express,
  sessions: SessionManager,
  ctx: MeasureContext,
  accountsUrl: string,
  batchRegistry: BatchRegistryFactory = createBatchRegistry
): void {
  const rpcSessions = new Map<string, RPCClientInfo>()
  const handleBatch = createBatchHandler(batchRegistry)

  function getAccountClient (token?: string): AccountClient {
    return getAccountClientRaw(accountsUrl, token)
  }

  // The direct create/update/remove/mixin operations below build their client with
  // `wrapPipeline(..., true)`, which runs as the system account and therefore bypasses
  // space-membership, role and read-only checks. They must only be reachable by trusted
  // system/service accounts. Regular clients must go through `/api/v1/tx`, which is
  // executed via the permission-checked `session.txRaw` path.
  function ensureSystemAccount (session: Session, res: ExpressResponse): boolean {
    if (session.getUser() !== systemAccountUuid) {
      sendError(res, 403, { message: 'Forbidden: system account required for direct operations' })
      return false
    }
    return true
  }

  // Centralized revocation resolution for verifyToken: the account is the source
  // of truth, so we simply ask it to validate the presenter's own token via an
  // existing method. A rejection (Unauthorized) means revoked or expired; any
  // other failure is transient and left for verifyToken's cache to retry.
  setApiTokenRevocationChecker(async (_apiTokenId, _token, raw) => {
    try {
      await getAccountClient(raw).getLoginInfoByToken()
      return false
    } catch (err: any) {
      if (err instanceof PlatformError && err.status?.code === platform.status.Unauthorized) {
        return true
      }
      throw err
    }
  })

  async function withSession (
    req: Request,
    res: ExpressResponse,
    method: string,
    operation: (
      ctx: ClientSessionCtx,
      session: Session,
      rateLimit: RateLimitInfo | undefined,
      token: string
    ) => Promise<void>
  ): Promise<void> {
    const batch = method === 'batch'
    const rejectBatch = (status: number, code: string): void => {
      if (!res.destroyed && !res.headersSent) {
        sendBatchJson(res, status, { error: { code } }, { Connection: 'close' })
      }
    }
    try {
      if (req.params.workspaceId === undefined || req.params.workspaceId === '') {
        res.writeHead(400, {})
        res.end('Missing workspace')
        return
      }
      const authorization = req.headers.authorization
      let token: string
      if (batch || method === 'bulk-write') {
        const bearerToken = parseBearerToken(authorization)
        if (bearerToken === undefined) {
          if (batch) rejectBatch(401, 'unauthorized')
          else sendError(res, 401, { message: 'Missing Authorization header' })
          return
        }
        token = bearerToken
      } else {
        // Node reports an absent header as undefined, not null.
        if (authorization == null || authorization.trim() === '') {
          sendError(res, 401, { message: 'Missing Authorization header' })
          return
        }
        token = authorization.split(' ')[1]
      }
      const workspaceId = batch ? req.params.workspaceId : decodeURIComponent(req.params.workspaceId)

      // Verify signature, expiry, and (for revokable API tokens) revocation.
      let decodedToken: Token
      try {
        decodedToken = await verifyToken(token)
      } catch (err: any) {
        // Keep the response opaque, but leave operators something to debug with:
        // expired, revoked and unverifiable all look identical from outside.
        ctx.warn('REST token rejected', { method, error: err?.message })
        if (batch) rejectBatch(401, 'unauthorized')
        else sendError(res, 401, { message: 'Invalid or revoked token' })
        return
      }
      if (workspaceId !== decodedToken.workspace) {
        if (batch) rejectBatch(403, 'forbidden')
        else sendError(res, 403, { message: 'Invalid workspace', workspace: decodedToken.workspace })
        return
      }

      let transactorRpc = rpcSessions.get(token)

      if (transactorRpc === undefined) {
        const cs: ConnectionSocket = createClosingSocket(token, rpcSessions)
        const s = await sessions.addSession(ctx, cs, decodedToken, token, token)
        if (!('session' in s)) {
          if (batch) {
            rejectBatch(403, 'forbidden')
            return
          }
          sendError(res, 403, {
            message: 'Failed to create session',
            mode: 'specialError' in s ? (s.specialError ?? '') : 'upgrading'
          })
          return
        }
        transactorRpc = { session: s.session, client: cs, workspaceId: s.workspaceId, context: s.context }
        rpcSessions.set(token, transactorRpc)
      }

      const rpc = transactorRpc
      const rateLimit = await sessions.handleRPC(
        rpc.context,
        rpc.session,
        method,
        rpc.client,
        async (ctx, rateLimit) => {
          await operation(ctx, rpc.session, rateLimit, token)
        }
      )
      if (rateLimit !== undefined) {
        if (batch) {
          if (res.destroyed || res.headersSent) return
          sendBatchJson(
            res,
            429,
            { error: { code: 'rejected' } },
            {
              ...rateLimitToHeaders(rateLimit),
              Connection: 'close'
            }
          )
          return
        }
        const { remaining, limit, reset, retryAfter } = rateLimit
        const retryHeaders: OutgoingHttpHeaders = {
          ...keepAliveOptions,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          'Retry-After': `${Math.max(Math.round((retryAfter ?? 0) / 1000), 1)}`,
          'Retry-After-ms': `${retryAfter ?? 1000}`,
          'X-RateLimit-Limit': `${limit}`,
          'X-RateLimit-Remaining': `${remaining}`,
          'X-RateLimit-Reset': `${reset}`
        }
        res.writeHead(429, retryHeaders)
        res.end(
          JSON.stringify({
            id: -1,
            error: unknownError('Rate limit')
          })
        )
      }
    } catch (err: any) {
      if (batch) rejectBatch(503, 'unavailable')
      else sendError(res, 500, { message: 'Failed to execute operation', error: err.message })
    }
  }

  app.get('/api/v1/ping/:workspaceId', (req, res) => {
    void withSession(req, res, 'ping', async (ctx, session, rateLimit) => {
      await session.ping(ctx)
      await sendJson(
        req,
        res,
        {
          pong: true,
          lastTx: ctx.pipeline.context.lastTx,
          lastHash: ctx.pipeline.context.lastHash,
          ...(batchRegistry === createBatchRegistry ? { batch: READ_BATCH_CAPABILITY } : {})
        },
        rateLimitToHeaders(rateLimit)
      )
    })
  })

  app.get('/api/v1/find-all/:workspaceId', (req, res) => {
    void withSession(req, res, 'findAll', async (ctx, session, rateLimit) => {
      const _class = req.query.class as Ref<Class<Doc>>
      const query = req.query.query !== undefined ? JSON.parse(req.query.query as string) : {}
      const options = req.query.options !== undefined ? JSON.parse(req.query.options as string) : {}
      if (req.query.limit !== undefined) {
        options.limit = parseInt(req.query.limit as string)
      }

      const domain = ctx.pipeline.context.hierarchy.findDomain(_class) ?? ''
      if (domain === '') {
        sendError(res, 404, {
          message: 'Failed to execute operation',
          error: 'Invalid class name is passed. Failed to findAll.'
        })
        return
      }

      const result = await session.findAllRaw(ctx, _class, query, options)
      await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
    })
  })

  app.post('/api/v1/batch/:workspaceId', (req, res) => {
    const deadlineAt = performance.now() + BATCH_LIMITS.durationMs
    const deadline = AbortSignal.timeout(BATCH_LIMITS.durationMs)
    const onTimeout = (): void => {
      if (!res.destroyed && !res.headersSent) {
        sendBatchJson(res, 422, { error: { code: 'budgetExceeded' } }, { Connection: 'close' })
      }
    }
    deadline.addEventListener('abort', onTimeout, { once: true })
    void withSession(req, res, 'batch', async (ctx, session, rateLimit) => {
      deadline.removeEventListener('abort', onTimeout)
      if (res.destroyed || res.headersSent) return
      await handleBatch(req, res, ctx, session, rateLimitToHeaders(rateLimit), deadline, deadlineAt)
    }).finally(() => {
      deadline.removeEventListener('abort', onTimeout)
    })
  })

  app.post('/api/v1/find-all/:workspaceId', (req, res) => {
    void withSession(req, res, 'findAll', async (ctx, session, rateLimit) => {
      const { _class, query, options }: any = (await retrieveJson(req)) ?? {}

      const result = await session.findAllRaw(ctx, _class, query, options)
      await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
    })
  })

  app.post('/api/v1/find-page/:workspaceId', (req, res) => {
    void withSession(req, res, 'findAllPage', async (ctx, session, rateLimit) => {
      const { _class, query, options }: any = (await retrieveJson(req)) ?? {}

      try {
        const result = await session.findAllPageRaw(ctx, _class, query, options)
        await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
      } catch (err: unknown) {
        if (err instanceof PlatformError && err.status.code === platform.status.BadRequest) {
          sendError(res, 400, {
            message: 'Failed to execute operation',
            error: 'Invalid pagination request'
          })
          return
        }
        throw err
      }
    })
  })

  const bulkWrite = new BulkWrite()
  const parseBulkBody = raw({ type: 'application/json', limit: BULK_BODY_LIMIT, inflate: false })
  app.post('/api/v1/bulk-write/:workspaceId', (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (req.get('Authorization') === undefined) {
      res.status(401).json({ error: 'authorization_required' })
      return
    }
    void withSession(req, res, 'bulk-write', async (ctx, session, rateLimit) => {
      res.set(rateLimitToHeaders(rateLimit))
      try {
        const body = await new Promise<unknown>((resolve, reject) => {
          parseBulkBody(req, res, (err?: unknown) => {
            if (err != null) reject(err)
            else resolve(req.body)
          })
        })
        if (!Buffer.isBuffer(body)) {
          res.status(415).json({ error: 'application_json_required' })
          return
        }
        const groups = await bulkWrite.run(ctx, session, req.get('Idempotency-Key'), body)
        res.json({ groups })
      } catch (err) {
        if (err instanceof BulkWriteError) {
          if (err.retryAfterMs !== undefined) res.set(retryAfterHeaders(err.retryAfterMs))
          res.status(err.status).json({ error: err.code })
          return
        }
        const status = (err as { status?: number } | undefined)?.status
        if (status === 413 || status === 415 || status === 400) {
          res.status(status).json({ error: 'invalid_body' })
          return
        }
        ctx.ctx.error('Bulk write request failed', { errorType: err instanceof Error ? err.name : typeof err })
        res.status(503).json({ error: 'bulk_write_unavailable' })
      }
    })
  })

  app.post('/api/v1/tx/:workspaceId', (req, res) => {
    void withSession(req, res, 'tx', async (ctx, session, rateLimit, token) => {
      const tx: any = (await retrieveJson(req)) ?? {}

      try {
        if (tx._class === core.class.TxDomainEvent) {
          const domainTx = tx as TxDomainEvent
          const { result } = await session.domainRequestRaw(ctx, domainTx.domain, {
            event: domainTx.event
          })
          await sendJson(req, res, result.value, rateLimitToHeaders(rateLimit))
        } else {
          const result = await session.txRaw(ctx, tx)
          await sendJson(req, res, result.result, rateLimitToHeaders(rateLimit))
        }
      } catch (err: unknown) {
        if (err instanceof PlatformError && err.status.code === platform.status.BadRequest) {
          sendError(res, 400, {
            message: 'Invalid tx',
            error: err.status
          })
          return
        }
        throw err
      }
    })
  })

  app.post('/api/v1/create/:workspaceId', (req, res) => {
    void withSession(req, res, 'v1-create', async (ctx, session, rateLimit) => {
      if (!ensureSystemAccount(session, res)) return
      const request: {
        _class: Ref<Class<any>>
        space: Ref<Space>
        attributes: Data<any>
        id?: Ref<any>
        modifiedOn?: Timestamp
        modifiedBy?: PersonId
      } = (await retrieveJson(req)) ?? {}

      const pid = session.getRawAccount().primarySocialId
      const client = wrapPipeline(ctx.ctx, ctx.pipeline, session.workspace, true)
      const ops = new TxOperations(client, pid)

      await sendJson(
        req,
        res,
        await ops.createDoc(
          request._class,
          request.space,
          request.attributes,
          request.id ?? generateId(),
          request.modifiedOn,
          request.modifiedBy ?? pid
        ),
        rateLimitToHeaders(rateLimit)
      )
    })
  })

  app.post('/api/v1/addCollection/:workspaceId', (req, res) => {
    void withSession(req, res, 'v1-addCollection', async (ctx, session, rateLimit) => {
      if (!ensureSystemAccount(session, res)) return
      const request: {
        _class: Ref<Class<any>>
        space: Ref<Space>
        attachedTo: Ref<any>
        attachedToClass: Ref<Class<any>>
        collection: string
        attributes: AttachedData<any>
        id?: Ref<any>
        modifiedOn?: Timestamp
        modifiedBy?: PersonId
      } = (await retrieveJson(req)) ?? {}

      const pid = session.getRawAccount().primarySocialId
      const client = wrapPipeline(ctx.ctx, ctx.pipeline, session.workspace, true)
      const ops = new TxOperations(client, pid)

      await sendJson(
        req,
        res,
        await ops.addCollection(
          request._class,
          request.space,
          request.attachedTo,
          request.attachedToClass,
          request.collection,
          request.attributes,
          request.id ?? generateId(),
          request.modifiedOn,
          request.modifiedBy ?? pid
        ),
        rateLimitToHeaders(rateLimit)
      )
    })
  })

  app.post('/api/v1/update/:workspaceId', (req, res) => {
    void withSession(req, res, 'v1-update', async (ctx, session, rateLimit) => {
      if (!ensureSystemAccount(session, res)) return
      const request: {
        _class: Ref<Class<any>>
        _id: Ref<any>
        space: Ref<Space>
        attachedTo: Ref<any>
        attachedToClass: Ref<Class<any>>
        collection: string
        update: DocumentUpdate<any>
        retrieve?: boolean
        modifiedOn?: Timestamp
        modifiedBy?: PersonId
      } = (await retrieveJson(req)) ?? {}

      const pid = session.getRawAccount().primarySocialId
      const client = wrapPipeline(ctx.ctx, ctx.pipeline, session.workspace, true)
      const rops = new TxOperations(client, pid)

      const hierarchy = ctx.pipeline.context.hierarchy
      async function doOp (): Promise<any> {
        if (hierarchy.isDerived(request._class, core.class.AttachedDoc)) {
          return await rops.updateCollection(
            request._class,
            request.space,
            request._id,
            request.attachedTo,
            request.attachedToClass,
            request.collection,
            request.update,
            request.retrieve,
            request.modifiedOn,
            request.modifiedBy ?? pid
          )
        }
        return await rops.updateDoc(
          request._class,
          request.space,
          request._id,
          request.update,
          request.retrieve,
          request.modifiedOn,
          request.modifiedBy ?? pid
        )
      }
      await sendJson(req, res, await doOp(), rateLimitToHeaders(rateLimit))
    })
  })

  app.post('/api/v1/createMixin/:workspaceId', (req, res) => {
    void withSession(req, res, 'v1-create', async (ctx, session, rateLimit) => {
      if (!ensureSystemAccount(session, res)) return
      const request: {
        objectId: Ref<Doc>
        objectClass: Ref<Class<Doc>>
        objectSpace: Ref<Space>
        mixin: Ref<Mixin<Doc>>
        attributes: MixinData<Doc, Doc>
        modifiedOn?: Timestamp
        modifiedBy?: PersonId
      } = (await retrieveJson(req)) ?? {}

      const pid = session.getRawAccount().primarySocialId
      const client = wrapPipeline(ctx.ctx, ctx.pipeline, session.workspace, true)
      const ops = new TxOperations(client, pid)

      await sendJson(
        req,
        res,
        await ops.createMixin(
          request.objectId,
          request.objectClass,
          request.objectSpace,
          request.mixin,
          request.attributes,
          request.modifiedOn,
          request.modifiedBy ?? pid
        ),
        rateLimitToHeaders(rateLimit)
      )
    })
  })
  app.post('/api/v1/updateMixin/:workspaceId', (req, res) => {
    void withSession(req, res, 'v1-create', async (ctx, session, rateLimit) => {
      if (!ensureSystemAccount(session, res)) return
      const request: {
        objectId: Ref<Doc>
        objectClass: Ref<Class<Doc>>
        objectSpace: Ref<Space>
        mixin: Ref<Mixin<Doc>>
        attributes: MixinUpdate<Doc, Doc>
        modifiedOn?: Timestamp
        modifiedBy?: PersonId
      } = (await retrieveJson(req)) ?? {}

      const pid = session.getRawAccount().primarySocialId
      const client = wrapPipeline(ctx.ctx, ctx.pipeline, session.workspace, true)
      const ops = new TxOperations(client, pid)

      await sendJson(
        req,
        res,
        await ops.updateMixin(
          request.objectId,
          request.objectClass,
          request.objectSpace,
          request.mixin,
          request.attributes,
          request.modifiedOn,
          request.modifiedBy ?? pid
        ),
        rateLimitToHeaders(rateLimit)
      )
    })
  })

  app.post('/api/v1/remove/:workspaceId', (req, res) => {
    void withSession(req, res, 'v1-create', async (ctx, session, rateLimit) => {
      if (!ensureSystemAccount(session, res)) return
      const request: {
        _class: Ref<Class<any>>
        _id: Ref<any>
        space: Ref<Space>
        modifiedOn?: Timestamp
        modifiedBy?: PersonId

        attachedTo: Ref<any>
        attachedToClass: Ref<Class<any>>
        collection: string
      } = (await retrieveJson(req)) ?? {}

      const pid = session.getRawAccount().primarySocialId
      const client = wrapPipeline(ctx.ctx, ctx.pipeline, session.workspace, true)
      const ops = new TxOperations(client, pid)

      if (ctx.pipeline.context.hierarchy.isDerived(request._class, core.class.AttachedDoc)) {
        await sendJson(
          req,
          res,
          await ops.removeCollection(
            request._class,
            request.space,
            request._id,
            request.attachedTo,
            request.attachedToClass,
            request.collection,
            request.modifiedOn,
            request.modifiedBy ?? pid
          ),
          rateLimitToHeaders(rateLimit)
        )
      } else {
        await sendJson(
          req,
          res,
          await ops.removeDoc(request._class, request.space, request._id),
          rateLimitToHeaders(rateLimit)
        )
      }
    })
  })

  /**
   * @deprecated Use /api/v1/tx/:workspaceIdd instead
   */
  app.post('/api/v1/event/:workspaceId', (req, res) => {
    void withSession(req, res, 'domainRequest', async (ctx, session) => {
      const event: any = (await retrieveJson(req)) ?? {}

      const { result } = await session.domainRequestRaw(ctx, COMMUNICATION_DOMAIN, {
        event
      })
      await sendJson(req, res, result.value)
    })
  })

  app.get('/api/v1/account/:workspaceId', (req, res) => {
    void withSession(req, res, 'account', async (ctx, session, rateLimit) => {
      const result = session.getRawAccount()
      await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
    })
  })

  app.get('/api/v1/load-model/:workspaceId', (req, res) => {
    void withSession(req, res, 'loadModel', async (ctx, session, rateLimit) => {
      const lastModelTx = parseInt((req.query.lastModelTx as string) ?? '0')
      const lastHash = req.query.lastHash as string
      const result = await session.loadModelRaw(ctx, lastModelTx, lastHash)
      const txes = Array.isArray(result) ? result : result.transactions
      const shouldFilter = req.query.full !== 'true'
      if (shouldFilter) {
        // we need to filter only hierarchy related txes.
        const allowedClasess: Ref<Class<Doc>>[] = [
          core.class.Class,
          core.class.Attribute,
          core.class.Mixin,
          core.class.Type,
          core.class.Status,
          core.class.Permission,
          core.class.Space,
          core.class.Tx
        ]
        const h = ctx.pipeline.context.hierarchy
        const filtered = txes.filter(
          (it) =>
            TxProcessor.isExtendsCUD(it._class) &&
            allowedClasess.some((cl) => h.isDerived((it as TxCUD<Doc>).objectClass, cl))
        )

        await sendJson(req, res, filtered, rateLimitToHeaders(rateLimit))
      } else {
        await sendJson(req, res, txes, rateLimitToHeaders(rateLimit))
      }
    })
  })

  app.get('/api/v1/search-fulltext/:workspaceId', (req, res) => {
    void withSession(req, res, 'searchFulltext', async (ctx, session, rateLimit) => {
      const query: SearchQuery = {
        query: req.query.query as string,
        classes: req.query.classes !== undefined ? JSON.parse(req.query.classes as string) : undefined,
        spaces: req.query.spaces !== undefined ? JSON.parse(req.query.spaces as string) : undefined
      }
      const options: SearchOptions = {
        limit: req.query.limit !== undefined ? parseInt(req.query.limit as string) : undefined
      }
      const result = await session.searchFulltextRaw(ctx, query, options)
      await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
    })
  })

  app.get('/api/v1/request/:domain/:operation/:workspaceId', (req, res) => {
    void withSession(req, res, 'domainRequest', async (ctx, session) => {
      const domain = req.params.domain as OperationDomain
      const operation = req.params.operation

      const params = req.query.params !== undefined ? JSON.parse(req.query.params as string) : {}

      const { result } = await session.domainRequestRaw(ctx, domain, {
        [operation]: { params }
      })
      await sendJson(req, res, result.value)
    })
  })

  app.post('/api/v1/request/:domain/:workspaceId', (req, res) => {
    void withSession(req, res, 'domainRequest', async (ctx, session) => {
      const domain = req.params.domain as OperationDomain
      const params = await retrieveJson(req)
      const { result } = await session.domainRequestRaw(ctx, domain, params)
      await sendJson(req, res, result.value)
    })
  })

  interface EnsurePersonOptions {
    addGuestEmployee?: boolean
  }

  app.post('/api/v1/ensure-person/:workspaceId', (req, res) => {
    void withSession(req, res, 'ensurePerson', async (ctx, session, rateLimit, token) => {
      const {
        socialType,
        socialValue,
        firstName,
        lastName,
        options
      }: {
        socialType: SocialIdType
        socialValue: string
        firstName: string
        lastName: string
        options?: EnsurePersonOptions
      } = (await retrieveJson(req)) ?? {}
      const accountClient = getAccountClient(token)

      const { uuid, socialId } = await accountClient.ensurePerson(socialType, socialValue, firstName, lastName)
      const primaryPersonId =
        session.getUser() === systemAccountUuid ? core.account.System : pickPrimarySocialId(session.getSocialIds())._id
      const txFactory: TxFactory = new TxFactory(primaryPersonId)

      let [person] = await session.findAllRaw(ctx, contact.class.Person, { personUuid: uuid }, { limit: 1 })
      let personRef: Ref<Person> = person?._id

      if (personRef === undefined) {
        const createPersonTx = txFactory.createTxCreateDoc(contact.class.Person, contact.space.Contacts, {
          avatarType: AvatarType.COLOR,
          name: combineName(firstName, lastName),
          personUuid: uuid
        })
        const createUniquePersonTx = txFactory.createTxApplyIf(
          core.space.Workspace,
          socialId,
          [],
          [
            {
              _class: contact.class.Person,
              query: { personUuid: uuid }
            }
          ],
          [createPersonTx],
          'createLocalPerson'
        )

        await session.txRaw(ctx, createUniquePersonTx)
        personRef = createPersonTx.objectId
        if (options?.addGuestEmployee === true) {
          ;[person] = await session.findAllRaw(ctx, contact.class.Person, { personUuid: uuid }, { limit: 1 })
        }
      }

      if (person !== undefined && options?.addGuestEmployee === true) {
        const h = ctx.pipeline.context.hierarchy
        if (!h.hasMixin(person, contact.mixin.Employee)) {
          const op = txFactory.createTxMixin(person._id, contact.class.Person, person.space, contact.mixin.Employee, {
            active: true,
            role: AccountRole.Guest
          })
          await session.txRaw(ctx, op)
        }
      }

      const [socialIdentity] = await session.findAllRaw(
        ctx,
        contact.class.SocialIdentity,
        {
          attachedTo: personRef,
          type: socialType,
          value: socialValue
        },
        { limit: 1 }
      )

      if (socialIdentity === undefined) {
        const data: AttachedData<SocialIdentity> = {
          key: buildSocialIdString({ type: socialType, value: socialValue }),
          type: socialType,
          value: socialValue,
          isDeleted: false
        }

        const addSocialIdentityTx = txFactory.createTxCollectionCUD(
          contact.class.Person,
          personRef,
          contact.space.Contacts,
          'socialIds',
          txFactory.createTxCreateDoc(
            contact.class.SocialIdentity,
            contact.space.Contacts,
            data as Data<SocialIdentity>,
            socialId as SocialIdentityRef
          )
        )

        await session.txRaw(ctx, addSocialIdentityTx)
      }

      const result = { uuid, socialId, localPerson: personRef }

      await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
    })
  })

  // To use in non-js (rust) clients that can't link to @hcengineering/core
  app.get('/api/v1/generate-id/:workspaceId', (req, res) => {
    void withSession(req, res, 'generateId', async (ctx, session, rateLimit) => {
      const result = { id: generateId() }
      await sendJson(req, res, result, rateLimitToHeaders(rateLimit))
    })
  })
}

function createClosingSocket (rawToken: string, rpcSessions: Map<string, RPCClientInfo>): ConnectionSocket {
  return {
    id: rawToken,
    isClosed: false,
    close: () => {
      rpcSessions.delete(rawToken)
    },
    send: async (ctx, msg, binary, compression) => {},
    isBackpressure: () => false,
    backpressure: async (ctx) => {},
    sendPong: () => {},
    data: () => ({}),
    readRequest: (buffer, binary) => ({ method: '', params: [], id: -1, time: Date.now() }),
    checkState: () => true
  }
}
