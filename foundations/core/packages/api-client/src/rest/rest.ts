//
// Copyright © 2025 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, {
  type Account,
  type AttachedData,
  type AttachedDoc,
  buildModel,
  type Class,
  concatLink,
  type Data,
  type Doc,
  type DocumentUpdate,
  type DocumentQuery,
  type DomainParams,
  type DomainRequestOptions,
  type DomainResult,
  type FindOptions,
  type FindPageOptions,
  type FindPageResult,
  type FindResult,
  type IterateOptions,
  Hierarchy,
  MeasureMetricsContext,
  type MeasureContext,
  type Mixin,
  type MixinData,
  type MixinUpdate,
  ModelDb,
  OperationDomain,
  PersonId,
  PersonUuid,
  type Ref,
  type Space,
  type Timestamp,
  type SearchOptions,
  type SearchQuery,
  type SearchResult,
  SocialIdType,
  type Tx,
  type TxResult,
  type WithLookup
} from '@hcengineering/core'
import { PlatformError, type Status } from '@hcengineering/platform'

import { BatchTransport, httpEndpoint } from '../batch-transport'
import type { BatchClient } from '../batch'
import { AuthOptions } from '../types'
import { getWorkspaceToken } from '../utils'
import type { EnsurePersonOptions, RestClient } from './types'
import { extractJson, RateLimitError, RestHttpError, withRetry } from './utils'

export function createRestClient (endpoint: string, workspaceId: string, token: string): RestClient & BatchClient {
  return new RestClientImpl(endpoint, workspaceId, token)
}

export async function connectRest (url: string, options: AuthOptions): Promise<RestClient & BatchClient> {
  const { endpoint, token, workspaceId } = await getWorkspaceToken(url, options)
  return createRestClient(endpoint, workspaceId, token)
}

const maxWriteAttempts = 5
const defaultRetryAfterMs = 1000
const minRetryAfterMs = 100
const defaultRateLimitRetryTimeout = 120000

function isRLE (err: unknown): err is RateLimitError {
  return err instanceof RateLimitError
}

interface WriteResponse {
  value: unknown
  status: number
}

interface WriteRetryState {
  attempts: number
  rateLimitRetryDeadline: number
}

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIdentifier (value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function unknownWriteOutcome (status?: number, cause?: unknown): RestHttpError {
  const error = new RestHttpError(status)
  error.outcomeUnknown = true
  if (cause !== undefined) error.cause = cause
  return error
}

export class RestClientImpl implements RestClient, BatchClient {
  readonly batch: BatchClient['batch']

  endpoint: string

  slowDownTimer = 0
  currentRateLimit: { remaining: number, limit: number } = { remaining: 1000, limit: 1000 }

  remaining: number = 1000
  limit: number = 1000
  constructor (
    endpoint: string,
    readonly workspace: string,
    readonly token: string
  ) {
    this.endpoint = httpEndpoint(endpoint)
    this.batch = new BatchTransport(() => this.endpoint, workspace, token).batch
  }

  jsonHeaders (): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + this.token,
      'accept-encoding': 'snappy, gzip'
    }
  }

  requestInit (): RequestInit {
    return {
      method: 'GET',
      keepalive: true,
      headers: this.jsonHeaders()
    }
  }

  async findAll<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    const params = new URLSearchParams()
    params.append('class', _class)
    if (query !== undefined && Object.keys(query).length > 0) {
      params.append('query', JSON.stringify(query))
    }
    if (options !== undefined && Object.keys(options).length > 0) {
      params.append('options', JSON.stringify(options))
    }
    const requestUrl = concatLink(this.endpoint, `/api/v1/find-all/${this.workspace}?${params.toString()}`)
    const result = await withRetry<FindResult<T> & { error?: Status }>(async () => {
      const response = await fetch(requestUrl, this.requestInit())
      if (!response.ok) {
        await this.checkRateLimits(response)
        throw new RestHttpError(response.status)
      }
      this.updateRateLimit(response)
      return await extractJson<FindResult<T>>(response)
    }, isRLE)

    if (result.error !== undefined) {
      throw new PlatformError(result.error)
    }

    if (result.lookupMap !== undefined) {
      // We need to extract lookup map to document lookups
      for (const d of result) {
        if (d.$lookup !== undefined) {
          for (const [k, v] of Object.entries(d.$lookup)) {
            if (!Array.isArray(v)) {
              ;(d as any).$lookup[k] = result.lookupMap[v]
            } else {
              ;(d as any).$lookup[k] = v.map((it) => result.lookupMap?.[it])
            }
          }
        }
      }
      delete result.lookupMap
    }

    // We need to revert deleted query simple values.
    // We need to get rid of simple query parameters matched in documents
    for (const doc of result) {
      if (doc._class == null) {
        doc._class = _class
      }
      for (const [k, v] of Object.entries(query)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          if ((doc as any)[k] == null) {
            ;(doc as any)[k] = v
          }
        }
      }
    }

    return result
  }

  async findAllPage<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options: FindPageOptions<T>
  ): Promise<FindPageResult<T>> {
    const requestUrl = concatLink(this.endpoint, `/api/v1/find-page/${this.workspace}`)
    const result = await withRetry<FindPageResult<T> & { error?: Status }>(async () => {
      const response = await fetch(requestUrl, {
        method: 'POST',
        keepalive: true,
        headers: this.jsonHeaders(),
        body: JSON.stringify({ _class, query, options })
      })
      if (!response.ok) {
        await this.checkRateLimits(response)
        throw new RestHttpError(response.status)
      }
      this.updateRateLimit(response)
      return await extractJson<FindPageResult<T>>(response)
    }, isRLE)

    if (result.error !== undefined) {
      throw new PlatformError(result.error)
    }
    if (result.lookupMap !== undefined) {
      for (const doc of result.docs) {
        if (doc.$lookup !== undefined) {
          const lookup = doc.$lookup as Record<string, unknown>
          for (const [key, value] of Object.entries(lookup)) {
            if (Array.isArray(value)) {
              lookup[key] = value.map((item) => result.lookupMap?.[item])
            } else {
              lookup[key] = result.lookupMap[value as string]
            }
          }
        }
      }
      delete result.lookupMap
    }
    for (const doc of result.docs) {
      const docRecord = doc as Record<string, unknown>
      for (const [key, value] of Object.entries(query)) {
        if (
          (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
          docRecord[key] == null
        ) {
          docRecord[key] = value
        }
      }
      if (doc._class == null) {
        doc._class = _class
      }
    }
    return result
  }

  async *iterateAll<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: IterateOptions<T>
  ): AsyncIterable<WithLookup<T>> {
    let cursor: string | undefined
    do {
      const page = await this.findAllPage(_class, query, {
        ...options,
        limit: options?.limit ?? 500,
        cursor
      })
      for (const doc of page.docs) {
        yield doc
      }
      cursor = page.nextCursor
    } while (cursor !== undefined)
  }

  private async checkRate (): Promise<void> {
    if (this.currentRateLimit.remaining < this.currentRateLimit.limit / 3) {
      if (this.slowDownTimer < 50) {
        this.slowDownTimer += 50
      }
      this.slowDownTimer++
    } else if (this.slowDownTimer > 0) {
      this.slowDownTimer--
    }
    if (this.slowDownTimer > 0) {
      // We need to wait a bit to avoid ban.
      await new Promise((resolve) => setTimeout(resolve, this.slowDownTimer))
    }
  }

  private updateRateLimit (response: Response): void {
    const rateLimitLimit: number = parseInt(response.headers.get('X-RateLimit-Limit') ?? '100')
    const remaining: number = parseInt(response.headers.get('X-RateLimit-Remaining') ?? '100')
    this.currentRateLimit = { remaining, limit: rateLimitLimit }
  }

  private rateLimitDelay (response: Response): number {
    const retryAfter = response.headers.get('Retry-After')
    const retryAfterMs = response.headers.get('Retry-After-ms')
    const rateLimitReset = response.headers.get('X-RateLimit-Reset')
    this.updateRateLimit(response)
    const retryAfterSeconds = retryAfter != null ? Number(retryAfter) : NaN
    const requestedWaitTime =
      (retryAfterMs != null ? parseInt(retryAfterMs) : undefined) ??
      (retryAfter != null
        ? Number.isFinite(retryAfterSeconds)
          ? retryAfterSeconds * 1000
          : Date.parse(retryAfter) - Date.now()
        : rateLimitReset != null
          ? new Date(parseInt(rateLimitReset)).getTime() - Date.now()
          : defaultRetryAfterMs)
    return Number.isFinite(requestedWaitTime) && requestedWaitTime > 0
      ? Math.max(requestedWaitTime, minRetryAfterMs)
      : defaultRetryAfterMs
  }

  private async checkRateLimits (response: Response, rateLimitRetryDeadline?: number): Promise<void> {
    if (response.status !== 429) return
    const waitTime = this.rateLimitDelay(response)
    if (rateLimitRetryDeadline !== undefined && Date.now() + waitTime >= rateLimitRetryDeadline) {
      throw new RateLimitError(waitTime, true)
    }
    await new Promise((resolve) => setTimeout(resolve, waitTime))
    throw new RateLimitError(waitTime, false)
  }

  async getAccount (): Promise<Account> {
    const requestUrl = concatLink(this.endpoint, `/api/v1/account/${this.workspace}`)
    await this.checkRate()
    const result = await withRetry<Account & { error?: Status }>(async () => {
      const response = await fetch(requestUrl, this.requestInit())
      if (!response.ok) {
        await this.checkRateLimits(response)
        throw new RestHttpError(response.status)
      }
      this.updateRateLimit(response)
      return await extractJson<Account>(response)
    })
    if (result.error !== undefined) {
      throw new PlatformError(result.error)
    }
    return result
  }

  async getModel (full: boolean = false, ctx?: MeasureContext): Promise<{ hierarchy: Hierarchy, model: ModelDb }> {
    const requestUrl = new URL(concatLink(this.endpoint, `/api/v1/load-model/${this.workspace}`))
    if (full) {
      requestUrl.searchParams.append('full', 'true')
    }
    await this.checkRate()
    const result = await withRetry<{ hierarchy: Hierarchy, model: ModelDb, error?: Status }>(async () => {
      const response = await fetch(requestUrl, this.requestInit())
      if (!response.ok) {
        await this.checkRateLimits(response)
        throw new RestHttpError(response.status)
      }
      this.updateRateLimit(response)

      const modelResponse: Tx[] = await extractJson<Tx[]>(response)

      const hierarchy = new Hierarchy()
      const model = new ModelDb(hierarchy)

      buildModel(ctx ?? new MeasureMetricsContext('loadModel', {}), modelResponse, undefined, hierarchy, model)

      return { hierarchy, model }
    }, isRLE)
    if (result.error !== undefined) {
      throw new PlatformError(result.error)
    }
    return result
  }

  async findOne<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<WithLookup<T> | undefined> {
    return (await this.findAll(_class, query, { ...options, limit: 1 })).shift()
  }

  private async sendWrite (
    requestUrl: string,
    body: string,
    retryState: WriteRetryState = {
      attempts: 0,
      rateLimitRetryDeadline: Date.now() + defaultRateLimitRetryTimeout
    }
  ): Promise<WriteResponse> {
    while (true) {
      retryState.attempts++
      let response: Response
      try {
        response = await fetch(requestUrl, {
          method: 'POST',
          headers: this.jsonHeaders(),
          keepalive: true,
          body
        })
      } catch (error) {
        throw unknownWriteOutcome(undefined, error)
      }
      if (response.status === 429) {
        const delay = this.rateLimitDelay(response)
        if (retryState.attempts === maxWriteAttempts || Date.now() + delay >= retryState.rateLimitRetryDeadline) {
          throw new RateLimitError(delay, false)
        }
        await new Promise((resolve) => setTimeout(resolve, delay))
        continue
      }
      if (!response.ok) {
        throw response.status >= 500 ? unknownWriteOutcome(response.status) : new RestHttpError(response.status)
      }
      this.updateRateLimit(response)
      let value: unknown
      try {
        value = await extractJson<unknown>(response)
      } catch (error) {
        throw unknownWriteOutcome(response.status, error)
      }
      if (isRecord(value) && value.error !== undefined) {
        const status = value.error
        if (!isRecord(status) || typeof status.code !== 'string' || typeof status.severity !== 'number') {
          throw unknownWriteOutcome(response.status)
        }
        throw new PlatformError(status as unknown as Status)
      }
      return { value, status: response.status }
    }
  }

  async tx (tx: Tx): Promise<TxResult> {
    const { value, status } = await this.v1Write('tx', tx)
    if (value == null) return {}
    // Domain events return the handler's payload, including scalar values.
    if (tx._class === core.class.TxDomainEvent) return value
    // A nonempty array carries results for a compound transaction.
    if (Array.isArray(value)) return value.length > 0 ? value : {}
    if (!isRecord(value)) throw unknownWriteOutcome(status)
    return value
  }

  async searchFulltext (query: SearchQuery, options: SearchOptions): Promise<SearchResult> {
    const result = await withRetry<SearchResult & { error?: Status }>(async () => {
      const params = new URLSearchParams()
      params.append('query', query.query)
      if (query.classes != null && Object.keys(query.classes).length > 0) {
        params.append('classes', JSON.stringify(query.classes))
      }
      if (query.spaces != null && Object.keys(query.spaces).length > 0) {
        params.append('spaces', JSON.stringify(query.spaces))
      }
      if (options.limit != null) {
        params.append('limit', `${options.limit}`)
      }
      const requestUrl = concatLink(this.endpoint, `/api/v1/search-fulltext/${this.workspace}?${params.toString()}`)
      const response = await fetch(requestUrl, {
        method: 'GET',
        headers: this.jsonHeaders(),
        keepalive: true
      })
      if (!response.ok) {
        await this.checkRateLimits(response)
        throw new RestHttpError(response.status)
      }
      this.updateRateLimit(response)
      return await extractJson<TxResult>(response)
    })
    if (result.error !== undefined) {
      throw new PlatformError(result.error)
    }
    return result
  }

  async domainRequest<T> (
    domain: OperationDomain,
    params: DomainParams,
    options?: DomainRequestOptions
  ): Promise<DomainResult<T>> {
    const requestUrl = concatLink(this.endpoint, `/api/v1/request/${domain}/${this.workspace}`)
    const rateLimitRetryDeadline = Date.now() + (options?.retryTimeout ?? defaultRateLimitRetryTimeout)

    await this.checkRate()
    return await withRetry(
      async () => {
        const response = await fetch(requestUrl, {
          method: 'POST',
          headers: this.jsonHeaders(),
          keepalive: true,
          body: JSON.stringify(params)
        })
        if (!response.ok) {
          await this.checkRateLimits(response, rateLimitRetryDeadline)
          throw new RestHttpError(response.status)
        }
        this.updateRateLimit(response)
        const value = await extractJson<T>(response)
        return { domain, value }
      },
      isRLE,
      { retry: options?.retry === true, rateLimitRetryDeadline }
    )
  }

  async ensurePerson (
    socialType: SocialIdType,
    socialValue: string,
    firstName: string,
    lastName: string,
    options?: EnsurePersonOptions
  ): Promise<{ uuid: PersonUuid, socialId: PersonId, localPerson: string }> {
    const retryState: WriteRetryState = {
      attempts: 0,
      rateLimitRetryDeadline: Date.now() + defaultRateLimitRetryTimeout
    }
    let hadUnknownOutcome = false
    while (true) {
      try {
        const { value, status } = await this.v1Write(
          'ensure-person',
          {
            socialType,
            socialValue,
            firstName,
            lastName,
            options
          },
          retryState
        )
        if (
          !isRecord(value) ||
          !isIdentifier(value.uuid) ||
          !isIdentifier(value.socialId) ||
          !isIdentifier(value.localPerson)
        ) {
          throw unknownWriteOutcome(status)
        }
        return { uuid: value.uuid as PersonUuid, socialId: value.socialId as PersonId, localPerson: value.localPerson }
      } catch (error) {
        if (error instanceof RestHttpError && hadUnknownOutcome) {
          error.outcomeUnknown = true
        }
        if (
          !(error instanceof RestHttpError) ||
          error.outcomeUnknown !== true ||
          (error.httpStatus !== undefined && error.httpStatus < 500) ||
          retryState.attempts === maxWriteAttempts
        ) {
          throw error
        }
        hadUnknownOutcome = true
        await new Promise((resolve) => setTimeout(resolve, Math.pow(2, retryState.attempts - 1) * 100))
      }
    }
  }

  private async v1Write (op: string, data: object, retryState?: WriteRetryState): Promise<WriteResponse> {
    const requestUrl = concatLink(this.endpoint, `/api/v1/${op}/${this.workspace}`)
    await this.checkRate()
    return await this.sendWrite(requestUrl, JSON.stringify(data), retryState)
  }

  private async writeIdentifier<T extends Doc> (op: string, data: object): Promise<Ref<T>> {
    const { value, status } = await this.v1Write(op, data)
    if (!isIdentifier(value)) throw unknownWriteOutcome(status)
    return value as Ref<T>
  }

  private async writeResult (op: string, data: object): Promise<TxResult> {
    const { value, status } = await this.v1Write(op, data)
    if (value === null || (Array.isArray(value) && value.length === 0)) return {}
    if (!isRecord(value)) throw unknownWriteOutcome(status)
    return value
  }

  createDoc<T extends Doc> (
    _class: Ref<Class<T>>,
    space: Ref<Space>,
    attributes: Data<T>,
    id?: Ref<T>,
    modifiedOn?: Timestamp,
    modifiedBy?: PersonId
  ): Promise<Ref<T>> {
    return this.writeIdentifier<T>('create', {
      _class,
      space,
      attributes,
      id,
      modifiedBy,
      modifiedOn
    })
  }

  addCollection<T extends Doc, P extends AttachedDoc> (
    _class: Ref<Class<P>>,
    space: Ref<Space>,
    attachedTo: Ref<T>,
    attachedToClass: Ref<Class<T>>,
    collection: Extract<keyof T, string> | string,
    attributes: AttachedData<P>,
    id?: Ref<P>,
    modifiedOn?: Timestamp,
    modifiedBy?: PersonId
  ): Promise<Ref<P>> {
    return this.writeIdentifier<P>('addCollection', {
      _class,
      space,
      attachedTo,
      attachedToClass,
      collection,
      attributes,
      id,
      modifiedBy,
      modifiedOn
    })
  }

  update<T extends Doc> (
    doc: T,
    update: DocumentUpdate<T>,
    retrieve?: boolean,
    modifiedOn?: Timestamp,
    modifiedBy?: PersonId
  ): Promise<TxResult> {
    const req = {
      _class: doc._class,
      _id: doc._id,
      space: doc.space,
      update,
      retrieve,
      modifiedBy,
      modifiedOn
    }
    const adoc = doc as any as AttachedDoc
    if (adoc.attachedTo !== undefined && adoc.attachedToClass !== undefined && adoc.collection !== undefined) {
      ;(req as any as AttachedDoc).attachedTo = adoc.attachedTo
      ;(req as any as AttachedDoc).attachedToClass = adoc.attachedToClass
      ;(req as any as AttachedDoc).collection = adoc.collection
    }
    return this.writeResult('update', req)
  }

  remove<T extends Doc> (doc: T, modifiedOn?: Timestamp, modifiedBy?: PersonId): Promise<TxResult> {
    const req = {
      _class: doc._class,
      _id: doc._id,
      space: doc.space,
      modifiedBy,
      modifiedOn
    }
    const adoc = doc as any as AttachedDoc
    if (adoc.attachedTo !== undefined && adoc.attachedToClass !== undefined && adoc.collection !== undefined) {
      ;(req as any as AttachedDoc).attachedTo = adoc.attachedTo
      ;(req as any as AttachedDoc).attachedToClass = adoc.attachedToClass
      ;(req as any as AttachedDoc).collection = adoc.collection
    }
    return this.writeResult('remove', req)
  }

  createMixin<D extends Doc, M extends D> (
    objectId: Ref<D>,
    objectClass: Ref<Class<D>>,
    objectSpace: Ref<Space>,
    mixin: Ref<Mixin<M>>,
    attributes: MixinData<D, M>,
    modifiedOn?: Timestamp,
    modifiedBy?: PersonId
  ): Promise<TxResult> {
    return this.writeResult('createMixin', {
      objectId,
      objectClass,
      objectSpace,
      mixin,
      attributes,
      modifiedOn,
      modifiedBy
    })
  }

  updateMixin<D extends Doc, M extends D> (
    objectId: Ref<D>,
    objectClass: Ref<Class<D>>,
    objectSpace: Ref<Space>,
    mixin: Ref<Mixin<M>>,
    attributes: MixinUpdate<D, M>,
    modifiedOn?: Timestamp,
    modifiedBy?: PersonId
  ): Promise<TxResult> {
    return this.writeResult('updateMixin', {
      objectId,
      objectClass,
      objectSpace,
      mixin,
      attributes,
      modifiedOn,
      modifiedBy
    })
  }
}
