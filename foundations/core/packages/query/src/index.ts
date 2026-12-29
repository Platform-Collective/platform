//
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2026 Intabia Fusion.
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

import { Analytics } from '@hcengineering/analytics'
import core, {
  Association,
  AssociationQuery,
  BulkUpdateEvent,
  Class,
  Client,
  DOMAIN_MODEL,
  Doc,
  DocumentQuery,
  FindOptions,
  FindPageOptions,
  FindPageResult,
  FindResult,
  Hierarchy,
  IndexingUpdateEvent,
  Lookup,
  LookupData,
  Mixin,
  ModelDb,
  Ref,
  Relation,
  ReverseLookups,
  SearchOptions,
  SearchQuery,
  SearchResult,
  SortingQuery,
  Space,
  Tx,
  TxCreateDoc,
  TxMixin,
  TxProcessor,
  TxRemoveDoc,
  TxResult,
  TxUpdateDoc,
  TxWorkspaceEvent,
  WithLookup,
  WithTx,
  WorkspaceEvent,
  checkMixinKey,
  clone,
  findProperty,
  generateId,
  getObjectValue,
  matchQuery,
  platformNow,
  RateLimiter,
  reduceCalls,
  resultSort,
  shouldShowArchived,
  toFindResult,
  type DomainParams,
  type DomainRequestOptions,
  type DomainResult,
  type IterateOptions,
  type OperationDomain
} from '@hcengineering/core'
import { deepEqual } from 'fast-equals'
import { clearOptimisticCreate, isOptimisticCreate, markOptimisticCreate } from './optimistic'
import { Refs } from './refs'
import { ResultArray } from './results'
import { Callback, Query, type QueryId } from './types'

const CACHE_SIZE = 125

/**
 * @public
 * Stats returned from {@link LiveQuery.refreshConnect} so callers can log
 * what was dropped vs refreshed after a reconnect.
 */
export interface RefreshConnectStats {
  gapMs: number
  dropIdle: boolean
  droppedQueries: number
  droppedDocs: number
  activeQueries: number
  activeDocs: number
  droppedByClass: Map<string, { count: number, docs: number }>
  activeByClass: Map<string, { count: number, docs: number }>
}

// An early create in flight. Settled once a confirmation, edit, mixin or removal arrives.
interface EarlyCreate {
  settled: boolean
}

/**
 * @public
 */
export class LiveQuery implements WithTx, Client {
  private readonly client: Client
  private readonly queries = new Map<Ref<Class<Doc>>, Map<QueryId, Query>>()
  private readonly queue = new Map<QueryId, Query & { lastUsed: number }>()
  private queryCounter: number = 0
  private closed: boolean = false
  private transactionRevision = 0

  private readonly queriesToUpdate = new Map<number, Query>()

  // Early creates still being applied to the registered queries, by document. A confirmation,
  // an edit, a mixin or a removal settles one for every query, including queries it has not
  // reached yet because an earlier query's lookup or search check was still pending.
  private readonly earlyCreates = new Map<Ref<Doc>, EarlyCreate>()

  private readonly refs = new Refs(() => this.getHierarchy())

  constructor (client: Client) {
    this.client = client
  }

  public isClosed (): boolean {
    return this.closed
  }

  async close (): Promise<void> {
    this.closed = true
    await this.client.close()
  }

  getHierarchy (): Hierarchy {
    return this.client.getHierarchy()
  }

  getModel (): ModelDb {
    return this.client.getModel()
  }

  // Drop idle queries when reconnect gap exceeds this window.
  // Idle = sits in queue with no active callbacks. Holding stale results across
  // long disconnects (sleep/network drop) is wasteful — drop and let next
  // subscription refetch fresh.
  static readonly IDLE_DROP_GAP_MS = 5000

  // Concurrency cap for parallel refresh after reconnect — avoid request storm.
  static readonly REFRESH_CONCURRENCY = 4

  // Reads a create confirmation refresh may make while transactions keep crossing them.
  static readonly CONFIRMATION_REFRESH_ATTEMPTS = 3

  // Perform refresh of content since connection established.
  // `lastReconnectGapMs` — ms since previous successful connection. When the
  // gap is large, drop idle queries instead of refreshing them.
  // Returns stats so the caller can log/track it.
  async refreshConnect (clean: boolean, lastReconnectGapMs: number = 0): Promise<RefreshConnectStats> {
    const dropIdle = lastReconnectGapMs > LiveQuery.IDLE_DROP_GAP_MS
    const sizeOf = (q: Query): number => (q.result instanceof Promise ? 0 : q.result.length)

    const stats: RefreshConnectStats = {
      gapMs: lastReconnectGapMs,
      dropIdle,
      droppedQueries: 0,
      droppedDocs: 0,
      activeQueries: 0,
      activeDocs: 0,
      droppedByClass: new Map(),
      activeByClass: new Map()
    }
    for (const q of [...this.queue.values()]) {
      if (q.callbacks.size === 0) {
        // No active callbacks. On long gap drop the cached result; otherwise
        // leave it — TTL eviction will clean it.
        if (dropIdle) {
          const docs = sizeOf(q)
          stats.droppedQueries++
          stats.droppedDocs += docs
          const key = q._class as string
          const prev = stats.droppedByClass.get(key) ?? { count: 0, docs: 0 }
          prev.count++
          prev.docs += docs
          stats.droppedByClass.set(key, prev)
          this.removeQueue(q)
        }
        continue
      }
      // Has callbacks but somehow ended up in queue — keep going to refresh below.
    }
    // Collect active subscriptions, refresh smallest first so quick queries
    // unblock UI before heavy ones.
    const active: Query[] = []
    for (const v of this.queries.values()) {
      for (const q of v.values()) {
        if (q.callbacks.size === 0) continue
        active.push(q)
        const docs = sizeOf(q)
        stats.activeQueries++
        stats.activeDocs += docs
        const key = q._class as string
        const prev = stats.activeByClass.get(key) ?? { count: 0, docs: 0 }
        prev.count++
        prev.docs += docs
        stats.activeByClass.set(key, prev)
      }
    }
    active.sort((a, b) => sizeOf(a) - sizeOf(b))

    const limiter = new RateLimiter(LiveQuery.REFRESH_CONCURRENCY)
    for (const q of active) {
      if (clean) {
        this.cleanQuery(q)
      }
      // q.refresh never rejects: reduceCalls catches and logs the error itself.
      void limiter.add(async () => {
        await this.refresh(q)
      })
    }
    await limiter.waitProcessing()
    return stats
  }

  private cleanQuery (q: Query): void {
    q.callbacks.forEach((callback) => {
      callback(toFindResult([], 0))
    })
    q.result = new ResultArray([], this.getHierarchy())
    q.refsRegistered = false
    q.total = -1
  }

  private matchClass (q: Query, doc: Doc): boolean {
    if (this.getHierarchy().isMixin(q._class)) {
      return this.getHierarchy().hasMixin(doc, q._class)
    }
    if (!this.getHierarchy().isDerived(doc._class, q._class)) {
      // Check if it is not a mixin and not match class
      const mixinClass = Hierarchy.mixinClass(doc)
      if (mixinClass === undefined || !this.getHierarchy().isDerived(mixinClass, q._class)) {
        return false
      }
    }
    return true
  }

  private match (q: Query, doc: Doc, skipLookup = false): boolean {
    if (!this.matchClass(q, doc)) return false
    doc = this.asMixin(doc, q._class)
    const query = q.query
    for (const key in query) {
      if (key === '$search') continue
      if (skipLookup && key.startsWith('$lookup')) continue
      const value = (query as any)[key]
      const result = findProperty([doc], key, value)
      if (result.length === 0) {
        return false
      }
    }
    return true
  }

  private createDumpQuery<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Query {
    const q = this.createQuery(_class, query, undefined, options)
    this.queue.set(q.id, { ...q, lastUsed: platformNow() })
    if (!(q.result instanceof Promise)) {
      q.result.clean()
    }
    return q
  }

  async findAll<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    if (this.client.getHierarchy().getDomain(_class) === DOMAIN_MODEL) {
      return await this.client.findAll(_class, query, options)
    }
    const opt = { ...(options ?? {}) }
    if (opt.projection !== undefined) {
      opt.projection = {
        ...opt.projection,
        _class: 1,
        space: 1,
        modifiedOn: 1
      }
    }

    // Perform one document queries if applicable.
    const d = this.refs.findFromDocs(_class, query, opt)
    if (d !== null) {
      return d
    }

    const q = this.findQuery(_class, query, opt) ?? this.createDumpQuery(_class, query, opt)
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    if (this.removeFromQueue(q, false)) {
      this.queue.set(q.id, { ...q, lastUsed: platformNow() })
      q.result.clean()
    }
    return toFindResult(q.result.getClone(), q.total)
  }

  findAllPage<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options: FindPageOptions<T>
  ): Promise<FindPageResult<T>> {
    return this.client.findAllPage(_class, query, options)
  }

  iterateAll<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: IterateOptions<T>
  ): AsyncIterable<WithLookup<T>> {
    return this.client.iterateAll(_class, query, options)
  }

  async domainRequest<T> (
    domain: OperationDomain,
    params: DomainParams,
    options?: DomainRequestOptions
  ): Promise<DomainResult<T>> {
    return await this.client.domainRequest(domain, params, options)
  }

  searchFulltext (query: SearchQuery, options: SearchOptions): Promise<SearchResult> {
    return this.client.searchFulltext(query, options)
  }

  async findOne<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<WithLookup<T> | undefined> {
    if (this.client.getHierarchy().getDomain(_class) === DOMAIN_MODEL) {
      return await this.client.findOne(_class, query, options)
    }
    if (options?.projection !== undefined) {
      options = {
        ...options,
        projection: {
          ...options.projection,
          _class: 1,
          space: 1,
          modifiedOn: 1
        }
      }
    }

    options = { ...options, limit: 1 }

    const d = this.refs.findFromDocs(_class, query, options)
    if (d !== null) {
      return d[0]
    }

    const q = this.findQuery(_class, query, options) ?? this.createDumpQuery(_class, query, options)
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    if (this.removeFromQueue(q, false)) {
      this.queue.set(q.id, { ...q, lastUsed: platformNow() })
      q.result.clean()
    }
    return q.result.getClone<WithLookup<T>>().shift()
  }

  private optionsCompare (opt1?: FindOptions<Doc>, opt2?: FindOptions<Doc>): boolean {
    const { ctx: _1, ..._opt1 } = (opt1 ?? {}) as any
    const { ctx: _2, ..._opt2 } = (opt2 ?? {}) as any
    return deepEqual(_opt1, _opt2)
  }

  private queryCompare (q1: DocumentQuery<Doc>, q2: DocumentQuery<Doc>): boolean {
    if (Object.keys(q1).length !== Object.keys(q2).length) {
      return false
    }
    return deepEqual(q1, q2)
  }

  private findQuery<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Query | undefined {
    const queries = this.getQueueMap(_class)
    if (queries === undefined) return

    for (const q of queries.values()) {
      if (!this.queryCompare(query, q.query) || !this.optionsCompare(options, q.options)) continue
      return q
    }
  }

  private removeFromQueue (q: Query, update = true): boolean {
    if (q.callbacks.size === 0) {
      const removed = this.queue.delete(q.id)
      if (removed) {
        if (update) {
          if (!(q.result instanceof Promise)) {
            this.refs.updateDocuments(q, q.result.getDocs(), true)
            // Unregistered from Refs, so a revived query has to register the result again.
            q.refsRegistered = false
          }
        }
        return true
      }
    }
    return false
  }

  private pushCallback (
    q: Query,
    callback: {
      callback: (result: Doc[]) => void
      callbackId: string
    }
  ): void {
    q.callbacks.set(callback.callbackId, callback.callback)
    // A microtask delivers the cached result before the next render; setTimeout costs >= 1ms.
    queueMicrotask(() => {
      void (async () => {
        if (q.result instanceof Promise) {
          q.result = await q.result
        }
        callback.callback(toFindResult(q.result.getResult(callback.callbackId), q.total))
      })()
    })
  }

  private getQuery<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    callback: {
      callback: (result: Doc[]) => void
      callbackId: string
    },
    options?: FindOptions<T>
  ): Query | undefined {
    const current = this.findQuery(_class, query, options)
    if (current !== undefined) {
      this.removeFromQueue(current, false)
      this.pushCallback(current, callback)

      return current
    }
  }

  private getQueueMap (_class: Ref<Class<Doc>>): Map<QueryId, Query> {
    let cq = this.queries.get(_class)
    if (cq === undefined) {
      cq = new Map()
      this.queries.set(_class, cq)
    }
    return cq
  }

  private createQuery<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    callback: { callback: (result: FindResult<T>) => void, callbackId: string } | undefined,
    options?: FindOptions<T>
  ): Query {
    const _query: DocumentQuery<T> = clone(query)
    const localResult = this.refs.findFromDocs(_class, query, options)
    const result = localResult != null ? Promise.resolve(localResult) : this.client.findAll(_class, query, options)
    const q: Query = {
      id: ++this.queryCounter,
      _class,
      query: _query,
      result: result.then((docs) => new ResultArray(docs, this.getHierarchy())),
      total: 0,
      options,
      callbacks: new Map(),
      refresh: reduceCalls(() => this.doRefresh(q)),
      refreshId: 0,
      pendingCreates: new Map(),
      refsRegistered: false
    }
    if (callback !== undefined) {
      q.callbacks.set(callback.callbackId, callback.callback as unknown as Callback)
    }
    this.getQueueMap(_class).set(q.id, q)
    result
      .then(async (result) => {
        q.total = result.total
        await this.callback(q)
      })
      .catch((err: any) => {
        Analytics.handleError(err)
        console.log('failed to update Live Query: ', err)
      })

    if (this.queue.size > CACHE_SIZE) {
      this.remove()
    }
    return q
  }

  private remove (): void {
    const used = Array.from(this.queue.values()).sort((a, b) => a.lastUsed - b.lastUsed)
    // Remove enough queries to bring the queue back down to 80% of CACHE_SIZE
    // This prevents constant cleanup cycles
    const targetSize = Math.floor(CACHE_SIZE * 0.8)
    const toRemove = Math.max(0, this.queue.size - targetSize)
    for (let i = 0; i < toRemove; i++) {
      const q = used.shift()
      if (q === undefined) return
      this.removeQueue(q)
    }
  }

  removeQueue (q: Query): void {
    const queries = this.getQueueMap(q._class)
    const removed = queries.delete(q.id)
    this.queue.delete(q.id)
    if (removed) {
      if (!(q.result instanceof Promise)) {
        this.refs.updateDocuments(q, q.result.getDocs(), true)
        q.refsRegistered = false
      }
    }
  }

  query<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    callback: (result: FindResult<T>) => void,
    options?: FindOptions<T>
  ): () => void {
    if (options?.projection !== undefined) {
      // Copy: callers compare options with their previous call; a mutated object never matches.
      options = {
        ...options,
        projection: {
          ...options.projection,
          _class: 1,
          space: 1,
          modifiedOn: 1
        }
      }
    }
    const callbackId = generateId()
    const q =
      this.getQuery(_class, query, { callback: callback as (result: Doc[]) => void, callbackId }, options) ??
      this.createQuery(_class, query, { callback, callbackId }, options)

    return () => {
      q.callbacks.delete(callbackId)
      if (q.callbacks.size === 0) {
        if (!(q.result instanceof Promise)) {
          q.result.clean()
        }
        this.queue.set(q.id, { ...q, lastUsed: platformNow() })
        // Check if we need to clean up the queue after adding this query
        if (this.queue.size > CACHE_SIZE) {
          this.remove()
        }
      }
    }
  }

  async queryFind<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    if (options?.projection !== undefined) {
      options = {
        ...options,
        projection: {
          ...options.projection,
          _class: 1,
          space: 1,
          modifiedOn: 1
        }
      }
    }
    const current = this.findQuery(_class, query, options)
    if (current === undefined) {
      const q = this.createQuery(
        _class,
        query,
        undefined, // No need of callback
        options
      )
      if (q.result instanceof Promise) {
        q.result = await q.result
      }
      return toFindResult(q.result.getClone(), q.total)
    }
    if (current.result instanceof Promise) {
      current.result = await current.result
    }
    return toFindResult(current.result.getClone(), current.total)
  }

  private async checkSearch (q: Query, _id: Ref<Doc>): Promise<boolean> {
    const match = await this.client.findOne(q._class, { $search: q.query.$search, _id }, q.options)
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    if (match === undefined) {
      if (q.options?.limit === q.result.length) {
        await this.refresh(q)
        return true
      } else {
        const doc = q.result.delete(_id)
        if (doc !== undefined) {
          this.refs.updateDocuments(q, [doc], true)
          if (q.options?.total === true) {
            q.total--
          }
        }
      }
    } else {
      const doc = q.result.findDoc(_id)
      if (doc !== undefined) {
        q.result.updateDoc(match, false)
        this.refs.updateDocuments(q, [match])
      }
    }
    return false
  }

  private async getDocFromCache (
    docCache: Map<string, Doc>,
    _id: Ref<Doc>,
    _class: Ref<Class<Doc>>,
    space: Ref<Space>,
    q: Query
  ): Promise<Doc | undefined> {
    const options: any = {}
    if (q.options?.associations !== undefined) {
      options.associations = q.options?.associations
    }
    if (q.options?.lookup !== undefined) {
      options.lookup = q.options?.lookup
    }

    const showArchived = shouldShowArchived(q.query, q.options)

    options.showArchived = showArchived
    const docIdKey = _id + JSON.stringify(options ?? {}) + q._class

    const current = docCache.get(docIdKey) ?? (await this.client.findOne<Doc>(q._class, { _id, space }, options))
    if (current !== undefined) {
      docCache.set(docIdKey, current)
    } else {
      docCache.delete(docIdKey)
    }
    return current
  }

  private asMixin (doc: Doc, mixin: Ref<Mixin<Doc>>): Doc {
    if (this.getHierarchy().isMixin(mixin)) {
      return this.getHierarchy().as(doc, mixin)
    }
    return doc
  }

  private async getCurrentDoc (
    q: Query,
    _id: Ref<Doc>,
    space: Ref<Space>,
    docCache: Map<string, Doc>
  ): Promise<boolean> {
    let current = await this.getDocFromCache(docCache, _id, q._class, space, q)
    if (q.result instanceof Promise) {
      q.result = await q.result
    }

    const pos = q.result.findDoc(_id)
    if (current !== undefined) {
      current = this.asMixin(current, q._class)
    }
    if (current !== undefined && this.match(q, current)) {
      // Clone: docCache hands the same object to every query in the batch, and later $inc txes
      // are applied per query - a shared object would be incremented once per subscriber.
      q.result.updateDoc(current)
      // The server copy may already hold an $inc still in flight; an equal-ts one must not reapply.
      q.result.setLoadedModifiedOn(_id, current.modifiedOn)
      this.refs.updateDocuments(q, [current])
    } else {
      if (q.options?.limit === q.result.length) {
        await this.refresh(q)
        return true
      } else if (pos !== undefined) {
        q.result.delete(_id)
        this.refs.updateDocuments(q, [pos], true)
        if (q.options?.total === true) {
          q.total--
        }
      }
    }
    return false
  }

  private async __updateMixinDoc (q: Query, updatedDoc: WithLookup<Doc>, tx: TxMixin<Doc, Doc>): Promise<void> {
    clearOptimisticCreate(updatedDoc)
    updatedDoc = TxProcessor.updateMixin4Doc(updatedDoc, tx)

    const ops = {
      ...tx.attributes,
      modifiedBy: tx.modifiedBy,
      modifiedOn: tx.modifiedOn
    }
    await this.__updateLookup(q, updatedDoc, ops)
  }

  private checkUpdatedDocMatch (q: Query, result: ResultArray, updatedDoc: WithLookup<Doc>): boolean {
    if (!this.match(q, updatedDoc)) {
      if (q.options?.limit === result.length) {
        void this.refresh(q)
        return true
      } else {
        result.delete(updatedDoc._id)
        this.refs.updateDocuments(q, [updatedDoc], true)
        if (q.options?.total === true) {
          q.total--
        }
      }
    } else {
      result.updateDoc(updatedDoc, false)
      this.refs.updateDocuments(q, [updatedDoc])
    }
    return false
  }

  protected async txMixin (tx: TxMixin<Doc, Doc>, docCache: Map<string, Doc>): Promise<TxResult> {
    this.settleEarlyCreate(tx.objectId)
    const hierarchy = this.client.getHierarchy()

    for (const queries of this.queries.entries()) {
      const isTx = hierarchy.isDerived(queries[0], core.class.Tx)

      for (const q of queries[1].values()) {
        if (isTx) {
          // handle add since Txes are immutable
          if (this.match(q, tx, q.options?.lookup !== undefined)) {
            await this.handleDocAdd(q, tx, true, docCache)
          }
          await this.handleDocAddLookup(q, tx)
          continue
        }
        q.pendingCreates.delete(tx.objectId)
        if (q.result instanceof Promise) {
          q.result = await q.result
        }
        let updatedDoc = q.result.findDoc(tx.objectId)
        if (updatedDoc !== undefined) {
          // If query contains search we must check use fulltext
          if (q.query.$search != null && q.query.$search.length > 0) {
            const searchRefresh = await this.checkSearch(q, tx.objectId)
            if (searchRefresh) {
              continue
            }
          } else {
            if (updatedDoc.modifiedOn < tx.modifiedOn) {
              await this.__updateMixinDoc(q, updatedDoc, tx)
              updatedDoc = this.asMixin(updatedDoc, q._class)
              const updateRefresh = this.checkUpdatedDocMatch(q, q.result, updatedDoc)
              if (updateRefresh) {
                continue
              }
            } else {
              const currentRefresh = await this.getCurrentDoc(q, updatedDoc._id, updatedDoc.space, docCache)
              if (currentRefresh) {
                continue
              }
            }
          }
          await this.sort(q, tx)
          const udoc = q.result.findDoc(tx.objectId)
          await this.updatedDocCallback(q, q.result, udoc)
        } else if (queries[0] === tx.mixin) {
          // Mixin potentially added to object we doesn't have in out results
          const doc = await this.client.findOne(q._class, { ...q.query, _id: tx.objectId }, q.options)
          if (doc !== undefined) {
            if (this.match(q, doc, q.options?.lookup !== undefined)) {
              await this.handleDocAdd(q, doc, false, docCache)
            }
            await this.handleDocAddLookup(q, doc)
          }
        }
        await this.handleDocUpdateLookup(q, tx)
        await this.handleDocUpdateRelation(q, tx)
      }
    }
    return {}
  }

  async txUpdateDoc (tx: TxUpdateDoc<Doc>, docCache: Map<string, Doc>): Promise<TxResult> {
    this.settleEarlyCreate(tx.objectId)
    for (const queries of this.queries.entries()) {
      const isTx = this.client.getHierarchy().isDerived(queries[0], core.class.Tx)
      for (const q of queries[1].values()) {
        if (isTx) {
          // handle add since Txes are immutable
          // await this.handleDocAdd(q, tx, true, docCache)
          if (this.match(q, tx, q.options?.lookup !== undefined)) {
            await this.handleDocAdd(q, tx, true, docCache)
          }
          await this.handleDocAddLookup(q, tx)
          continue
        }
        await this.handleDocUpdate(q, tx, docCache)
      }
    }
    return {}
  }

  private async handleDocUpdate (q: Query, tx: TxUpdateDoc<Doc>, docCache: Map<string, Doc>): Promise<void> {
    // An edit may change membership while a create is pending. An absent copy then
    // needs authoritative membership/counts instead of reusing its original contribution.
    q.pendingCreates.delete(tx.objectId)
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    const updatedDoc = q.result.findDoc(tx.objectId)
    if (updatedDoc !== undefined) {
      // If query contains search we must check use fulltext
      if (q.query.$search != null && q.query.$search.length > 0) {
        const searchRefresh = await this.checkSearch(q, tx.objectId)
        if (searchRefresh) return
      } else {
        // $inc is commutative, so an equal-timestamp $inc-only tx (derived counter
        // txes share the parent tx timestamp) is applied locally instead of
        // re-fetching the doc from the server — UNLESS the doc was freshly loaded
        // from the server at this exact modifiedOn timestamp (in which case it already
        // incorporates the $inc from the database).
        const isLoadedAtSameTs = q.result.isLoadedAtModifiedOn(tx.objectId, tx.modifiedOn)
        const isIncOnly = tx.operations.$inc != null && Object.keys(tx.operations).every((k) => k === '$inc')
        const incOnlyAtSameTime = !isLoadedAtSameTs && updatedDoc.modifiedOn === tx.modifiedOn && isIncOnly
        // A re-delivered tx (reconnect replay, double notify) must change nothing at all. Applying
        // it moves the doc to tx.modifiedOn, so the repeat arrives as an equal-timestamp $inc.
        if (incOnlyAtSameTime && q.result.isIncApplied(tx.objectId, tx._id, tx.modifiedOn)) {
          return
        }
        if (updatedDoc.modifiedOn < tx.modifiedOn || incOnlyAtSameTime || tx.meta?.forceApply === true) {
          await this.__updateDoc(q, updatedDoc, tx)
          if (isIncOnly) {
            q.result.markIncApplied(tx.objectId, tx._id, tx.modifiedOn)
          }
          const updateRefresh = this.checkUpdatedDocMatch(q, q.result, updatedDoc)
          if (updateRefresh) {
            return
          }
        } else {
          const currentRefresh = await this.getCurrentDoc(q, updatedDoc._id, updatedDoc.space, docCache)
          if (currentRefresh) {
            return
          }
        }
      }
      await this.sort(q, tx)
      const udoc = q.result.findDoc(tx.objectId)
      await this.updatedDocCallback(q, q.result, udoc)
    } else if (this.matchQuerySync(q, tx) && (await this.matchQuery(q, tx, docCache))) {
      await this.sort(q, tx)
      const udoc = q.result.findDoc(tx.objectId)
      await this.updatedDocCallback(q, q.result, udoc)
    } else if (
      this.client.getHierarchy().isDerived(tx.objectClass, q._class) &&
      q.options?.total === true &&
      q.options.limit === q.result.length
    ) {
      // we can make object is not matching criteria, but it can be in not limited results, total can be changed
      await this.refresh(q)
      return
    }
    await this.handleDocUpdateLookup(q, tx)
    await this.handleDocUpdateRelation(q, tx)
  }

  private isPossibleAssociationTx (tx: TxUpdateDoc<Doc> | TxMixin<Doc, Doc>, association: Association): boolean {
    const h = this.getHierarchy()
    const byClass =
      h.isDerived(tx.objectClass, association.classA) ||
      h.isDerived(tx.objectClass, association.classB) ||
      h.isDerived(association.classA, tx.objectClass) ||
      h.isDerived(association.classB, tx.objectClass)
    if (byClass) {
      return true
    }
    if (tx._class === core.class.TxMixin) {
      const mixinTx = tx as TxMixin<Doc, Doc>
      return h.isDerived(mixinTx.mixin, association.classA) || h.isDerived(mixinTx.mixin, association.classB)
    }
    return false
  }

  private async handleDocUpdateRelation (q: Query, tx: TxUpdateDoc<Doc> | TxMixin<Doc, Doc>): Promise<void> {
    if (q.options?.associations === undefined) return
    for (const assoc of q.options.associations) {
      const association = this.getModel().findObject(assoc[0])
      if (association === undefined) continue
      if (this.isPossibleAssociationTx(tx, association)) {
        if (q.result instanceof Promise) {
          q.result = await q.result
        }
        const docs = q.result.getDocs()
        for (const doc of docs) {
          const docToUpdate =
            doc.$associations?.[`${association._id}_a`]?.find((it) => it._id === tx.objectId) ??
            doc.$associations?.[`${association._id}_b`]?.find((it) => it._id === tx.objectId)
          if (docToUpdate !== undefined) {
            if (tx._class === core.class.TxMixin) {
              TxProcessor.updateMixin4Doc(docToUpdate, tx as TxMixin<Doc, Doc>)
            } else {
              TxProcessor.updateDoc2Doc(docToUpdate, tx as TxUpdateDoc<Doc>)
            }
            q.result.updateDoc(doc, false)
            this.queriesToUpdate.set(q.id, q)
          }
        }
      }
    }
  }

  private async handleDocUpdateLookup (q: Query, tx: TxUpdateDoc<Doc> | TxMixin<Doc, Doc>): Promise<void> {
    if (q.options?.lookup === undefined) return
    const lookup = q.options.lookup
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    let needCallback = false
    needCallback = await this.processLookupUpdateDoc(q.result, lookup, tx)

    if (needCallback) {
      if (q.options?.sort !== undefined) {
        q.result.sort(q._class, q.options.sort, this.getHierarchy(), this.client.getModel())
      }
      await this.callback(q, true)
    }
  }

  private async processLookupUpdateDoc (
    docs: ResultArray,
    lookup: Lookup<Doc>,
    tx: TxUpdateDoc<Doc> | TxMixin<Doc, Doc>
  ): Promise<boolean> {
    let needCallback = false
    const lookupWays = this.getLookupWays(lookup, tx.objectClass)
    for (const lookupWay of lookupWays) {
      const [objWay, key, reverseLookupKey] = lookupWay
      for (const resDoc of docs.getDocs()) {
        const obj = getObjectValue(objWay, resDoc)
        if (obj === undefined) continue
        const value = getObjectValue('$lookup.' + key, obj)
        if (Array.isArray(value)) {
          let index = value.findIndex((p) => p._id === tx.objectId)
          if (this.client.getHierarchy().isDerived(tx.objectClass, core.class.AttachedDoc)) {
            if (reverseLookupKey !== undefined) {
              const reverseLookupValue = (
                tx._class === core.class.TxMixin
                  ? ((tx as TxMixin<Doc, Doc>).attributes as any)
                  : ((tx as TxUpdateDoc<Doc>).operations as any)
              )[reverseLookupKey]
              if (index !== -1 && reverseLookupValue !== undefined && reverseLookupValue !== obj._id) {
                value.splice(index, 1)
                index = -1
                needCallback = true
                docs.updateDoc(resDoc, false)
              } else if (index === -1 && reverseLookupValue === obj._id) {
                const doc = await this.findOne(tx.objectClass, { _id: tx.objectId })
                if (doc !== undefined) {
                  value.push(doc)
                  index = value.length - 1
                }
                needCallback = true
                docs.updateDoc(resDoc, false)
              }
            }
          }
          if (index !== -1) {
            if (tx._class === core.class.TxMixin) {
              TxProcessor.updateMixin4Doc(value[index], tx as TxMixin<Doc, Doc>)
            } else {
              TxProcessor.updateDoc2Doc(value[index], tx as TxUpdateDoc<Doc>)
            }
            needCallback = true
            docs.updateDoc(resDoc, false)
          }
        } else {
          if (obj[key] === tx.objectId) {
            if (obj.$lookup[key] !== undefined) {
              if (tx._class === core.class.TxMixin) {
                TxProcessor.updateMixin4Doc(obj.$lookup[key], tx as TxMixin<Doc, Doc>)
              } else {
                TxProcessor.updateDoc2Doc(obj.$lookup[key], tx as TxUpdateDoc<Doc>)
              }
              needCallback = true
              docs.updateDoc(resDoc, false)
            }
          }
        }
      }
    }
    return needCallback
  }

  private async refresh (q: Query): Promise<void> {
    // A change that waits to be reported stays, because the same result read again is not reported by itself.
    await q.refresh()
  }

  private async doRefresh (q: Query, reconciledId?: Ref<Doc>): Promise<void> {
    const qid = ++q.refreshId
    // A transaction can change revisions, membership or totals while the read is pending.
    // Only create confirmation refreshes read again then, and only a bounded number of times,
    // so a steady stream of transactions cannot keep them reading. Other refreshes, and a
    // confirmation refresh without attempts left, publish their last response as before.
    const attempts = reconciledId !== undefined ? LiveQuery.CONFIRMATION_REFRESH_ATTEMPTS : 1
    let attempt = 0
    let revision: number
    let res: FindResult<Doc>
    let current: ResultArray
    do {
      attempt++
      revision = this.transactionRevision
      res = await this.client.findAll(q._class, q.query, q.options)
      current = q.result instanceof Promise ? await q.result : q.result
      if (q.refreshId !== qid) return
    } while (revision !== this.transactionRevision && attempt < attempts)
    q.pendingCreates.clear()
    if (!deepEqual(res, current.getDocs()) || (res.total !== q.total && q.options?.total === true)) {
      if (reconciledId !== undefined) {
        this.refs.updateDocuments(q, current.getDocs(), true)
      }
      q.result = new ResultArray(res, this.getHierarchy())
      q.refsRegistered = false
      q.total = res.total
      if (reconciledId !== undefined) {
        this.refs.updateDocuments(q, q.result.getDocs(), false, reconciledId)
        q.refsRegistered = true
      }
      await this.callback(q)
    }
  }

  private matchQuerySync (q: Query, tx: TxUpdateDoc<Doc>): boolean {
    const clazz = this.getHierarchy().isMixin(q._class) ? this.getHierarchy().getBaseClass(q._class) : q._class
    const target = (tx.operations as any)._class ?? tx.objectClass
    if (!this.client.getHierarchy().isDerived(target, clazz)) {
      return false
    }
    return true
  }

  // Check if query is partially matched.
  private async matchQuery (q: Query, tx: TxUpdateDoc<Doc>, docCache: Map<string, Doc>): Promise<boolean> {
    const doc: Doc = {
      _id: tx.objectId,
      _class: tx.objectClass,
      modifiedBy: tx.modifiedBy,
      modifiedOn: tx.modifiedOn,
      space: tx.objectSpace
    }

    // we cannot handle $inc correctly, skip it
    const { $inc, ...ops } = tx.operations
    const matchedByInc =
      $inc != null &&
      Object.keys(q.query).some((key) => checkMixinKey(key, q._class, this.client.getHierarchy()) in $inc)

    const emptyOps = Object.keys(ops).length === 0
    if (emptyOps && $inc != null) {
      // $inc-only tx (e.g. collection counters): the doc was not in the result, and a
      // counter change cannot start matching unless the query/sort references that field.
      const incTouchesQuery = Object.keys($inc).some(
        (k) => (q.query as any)[k] !== undefined || (q.options?.sort as any)?.[k] !== undefined
      )
      if (!incTouchesQuery) {
        return false
      }
    }
    let matched = emptyOps || Object.keys(q.query).length === 0 || matchedByInc
    if (!emptyOps && !matchedByInc) {
      const virtualTx = {
        ...tx,
        operations: ops
      }

      TxProcessor.updateDoc2Doc(doc, virtualTx)

      for (const key in q.query) {
        const value = (q.query as any)[key]
        const tkey = checkMixinKey(key, q._class, this.client.getHierarchy())
        if (getObjectValue(tkey, doc) === undefined) continue
        const res = findProperty([doc], tkey, value)
        if (res.length === 0) {
          return false
        } else {
          matched = true
        }
      }
    }

    if (matched) {
      const realDoc = await this.getDocFromCache(docCache, doc._id, Hierarchy.mixinOrClass(doc), doc.space, q)

      if (realDoc == null) return false

      if (this.getHierarchy().isMixin(q._class)) {
        if (!this.getHierarchy().hasMixin(realDoc, q._class)) {
          return false
        }
      }
      const res = matchQuery([realDoc], q.query, q._class, this.client.getHierarchy())
      if (res.length === 1) {
        if (q.result instanceof Promise) {
          q.result = await q.result
        }
        const doc = res[0]
        q.result.setLoadedModifiedOn(doc._id, doc.modifiedOn) // as in getCurrentDoc
        const pos = q.result.findDoc(doc._id)
        if (pos !== undefined) {
          this.refs.updateDocuments(q, [q.result.updateDoc(doc)])
        } else {
          this.refs.updateDocuments(q, [q.result.push(doc)])
          if (q.options?.total === true) {
            q.total++
          }
        }
        return true
      }
    }
    return false
  }

  private async getLookupValue<T extends Doc> (
    _class: Ref<Class<T>>,
    doc: T,
    lookup: Lookup<T>,
    result: LookupData<T>
  ): Promise<void> {
    for (const key in lookup) {
      if (key === '_id') {
        await this.getReverseLookupValue(doc, lookup, result)
        continue
      }
      const value = (lookup as any)[key]
      const tkey = checkMixinKey(key, _class, this.client.getHierarchy())
      const refId = getObjectValue(tkey, doc)
      if (refId == null) continue

      if (Array.isArray(value)) {
        const [_class, nested] = value
        ;(result as any)[key] = await this.findOne(_class, { _id: refId })
        const nestedResult = {}
        const parent = (result as any)[key]
        if (parent !== undefined) {
          await this.getLookupValue(_class, parent, nested, nestedResult)
          Object.assign(parent, {
            $lookup: nestedResult
          })
        }
      } else {
        ;(result as any)[key] = await this.findOne(value, { _id: refId })
      }
    }
  }

  private async getReverseLookupValue<T extends Doc> (
    doc: T,
    lookup: ReverseLookups,
    result: LookupData<T>
  ): Promise<void> {
    for (const key in lookup._id) {
      if ((doc as any)[key] === undefined || (doc as any)[key] === 0) {
        continue
      }

      const value = lookup._id[key]

      let _class: Ref<Class<Doc>>
      let attr = 'attachedTo'

      if (Array.isArray(value)) {
        _class = value[0]
        attr = value[1]
      } else {
        _class = value
      }
      ;(result as any)[key] = await this.findAll(_class, { [attr]: doc._id })
    }
  }

  private async lookup<T extends Doc> (_class: Ref<Class<T>>, doc: T, lookup: Lookup<T>): Promise<void> {
    const result: LookupData<Doc> = {}
    await this.getLookupValue(_class, doc, lookup, result)
    ;(doc as WithLookup<Doc>).$lookup = result
  }

  private settleEarlyCreate (_id: Ref<Doc>): void {
    const early = this.earlyCreates.get(_id)
    if (early !== undefined) {
      early.settled = true
      this.earlyCreates.delete(_id)
    }
  }

  protected async txCreateDoc (tx: TxCreateDoc<Doc>, docCache: Map<string, Doc>): Promise<TxResult> {
    const docTx = TxProcessor.createDoc2Doc(tx)
    if (tx.meta?.isCreateConfirmation === true) {
      this.settleEarlyCreate(docTx._id)
    }
    const early: EarlyCreate | undefined = tx.meta?.isOptimisticCreate === true ? { settled: false } : undefined
    if (early !== undefined) {
      this.earlyCreates.set(docTx._id, early)
    }
    // Kept inline rather than in a helper: each extra async call delays a plain create's
    // notification, and creates notified without being awaited would get their updates coalesced.
    try {
      let revision = this.transactionRevision
      for (const queries of this.queries.entries()) {
        const doc = this.client.getHierarchy().isDerived(queries[0], core.class.Tx) ? tx : docTx
        // Once settled, the early create payload must not reach further queries or their lookups.
        const settled = (): boolean => doc !== tx && early?.settled === true
        for (const q of queries[1].values()) {
          if (settled()) continue
          if (
            doc !== tx &&
            tx.meta?.isOptimisticCreate === true &&
            this.matchClass(q, doc) &&
            !q.pendingCreates.has(doc._id)
          ) {
            q.pendingCreates.set(doc._id, false)
          }
          if (doc !== tx && tx.meta?.isCreateConfirmation === true && this.matchClass(q, doc)) {
            // Earlier queries in this transaction may have read before an intervening edit.
            if (revision !== this.transactionRevision) {
              docCache.clear()
              revision = this.transactionRevision
            }
            await this.reconcileCreate(q, doc, docCache)
            q.pendingCreates.delete(doc._id)
          } else if (this.match(q, doc, q.options?.lookup !== undefined)) {
            await this.handleDocAdd(q, this.asMixin(doc, q._class), true, docCache, doc !== tx ? early : undefined)
          }
          if (settled()) continue

          await this.handleDocAddLookup(q, doc)
          await this.handleDocAddRelation(q, doc)
        }
      }
    } finally {
      if (early !== undefined && this.earlyCreates.get(docTx._id) === early) {
        this.earlyCreates.delete(docTx._id)
      }
    }
    return {}
  }

  private async reconcileCreate (q: Query, doc: Doc, docCache: Map<string, Doc>): Promise<void> {
    doc = this.asMixin(doc, q._class)
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    const existing = q.result.findDoc(doc._id)
    const contributed = q.pendingCreates.get(doc._id) ?? (existing !== undefined ? true : undefined)
    if (existing === undefined && !this.match(q, doc, true)) {
      // The confirmed create is authoritative for its own fields. A document that fails them
      // cannot join this query, so skip lookups and reads and only release an earlier count.
      if (q.options?.total === true && contributed === true) {
        q.total--
        await this.callback(q, true)
      }
      return
    }
    // Edits/removals invalidate the early-create snapshot even when totals are not requested.
    // An absent document with unknown provenance must never be re-added from its create payload.
    if (existing === undefined && contributed === undefined) {
      await this.doRefresh(q, doc._id)
      return
    }
    const revision = this.transactionRevision
    if (existing === undefined && q.options?.lookup !== undefined) {
      // Resolve complete membership and sort keys before changing counts or choosing a window.
      await this.lookup(q._class, doc, q.options.lookup)
      // A later edit/removal invalidates the create snapshot while its lookup is pending.
      // Refresh before mutating results, totals or Refs, even when totals are not requested.
      if (revision !== this.transactionRevision) {
        docCache.clear()
        this.queriesToUpdate.delete(q.id)
        await this.doRefresh(q, doc._id)
        return
      }
    }
    const matches = this.match(q, doc)
    if (existing === undefined && !matches) {
      if (q.options?.total === true && contributed === true) {
        q.total--
        await this.callback(q, true)
      }
      return
    }
    if (q.query.$search != null) {
      this.queriesToUpdate.delete(q.id)
      await this.doRefresh(q, doc._id)
      return
    }
    if (existing === undefined) {
      if (q.options?.limit !== undefined && q.result.length >= q.options.limit) {
        const boundary = q.result.getDocs()[q.result.length - 1]
        if (boundary !== undefined && q.options.sort !== undefined) {
          const pair = [doc, boundary]
          resultSort(pair, q.options.sort, q._class, this.getHierarchy(), this.client.getModel())
          if (pair[0] === boundary) {
            if (q.options.total === true && contributed === false) {
              q.total++
              await this.callback(q, true)
            }
            return
          }
        }
        this.queriesToUpdate.delete(q.id)
        await this.doRefresh(q, doc._id)
        return
      }
      if (matches) {
        await this.handleDocAdd(q, doc, false, docCache, undefined, contributed !== true)
      }
      return
    }
    // Only explicitly marked, untouched local copies can be patched without a server read.
    // Server-loaded copies and later edits remain uncertain regardless of clock skew.
    const optimistic = isOptimisticCreate(existing)
    const current = optimistic
      ? this.asMixin({ ...existing, createdOn: doc.createdOn, modifiedOn: doc.modifiedOn }, q._class)
      : await this.getDocFromCache(docCache, doc._id, doc._class, doc.space, q)
    if (revision !== this.transactionRevision) {
      docCache.clear()
      this.queriesToUpdate.delete(q.id)
      await this.doRefresh(q, doc._id)
      return
    }
    const currentMatches = current !== undefined && this.match(q, current)
    const sort = q.options?.sort
    if (q.options?.limit === q.result.length && (q.options?.total !== true || q.total > q.result.length)) {
      // A document that stays before the old window edge cannot displace an unseen document.
      const boundary = q.result.getDocs()[q.result.length - 1]
      let staysInWindow = currentMatches
      if (current !== undefined && sort !== undefined) {
        const pair = [current, boundary]
        resultSort(pair, sort, q._class, this.getHierarchy(), this.client.getModel())
        staysInWindow = staysInWindow && pair[0] === current
      }
      if (!staysInWindow) {
        this.queriesToUpdate.delete(q.id)
        await this.doRefresh(q, doc._id)
        return
      }
    }
    if (current !== undefined && currentMatches) {
      const stored = q.result.updateDoc(current)
      if (!optimistic) {
        q.result.setLoadedModifiedOn(doc._id, current.modifiedOn)
      }
      // The client's optimistic timestamp may be ahead of the server's clock.
      this.refs.updateDocuments(q, [stored], false, doc._id)
      if (sort !== undefined) {
        q.result.sort(q._class, sort, this.getHierarchy(), this.client.getModel())
      }
    } else {
      q.result.delete(doc._id)
      this.refs.updateDocuments(q, [existing], true)
      if (q.options?.total === true) {
        q.total--
      }
    }
    await this.callback(q, true)
  }

  private async handleDocAdd (
    q: Query,
    doc: Doc,
    handleLookup = true,
    docCache: Map<string, Doc>,
    early?: EarlyCreate,
    count = true
  ): Promise<void> {
    const optimistic = early !== undefined
    // A confirmation, an edit, a mixin, a removal or a refresh can settle an early create during
    // any await below, also while its own processing of this query still waits. Its create payload
    // must then leave results, totals and Refs alone. Its pending entry stays as it is, so a waiting
    // confirmation still knows that this query has not counted the document.
    const dropped = (): boolean => early !== undefined && (early.settled || !q.pendingCreates.has(doc._id))
    let needPush = true
    if (q.result instanceof Promise) {
      q.result = await q.result
      if (dropped()) return
    }
    if (q.options?.lookup !== undefined && handleLookup) {
      await this.lookup(q._class, doc, q.options.lookup)
      if (dropped()) return
      const matched = this.match(q, doc)
      if (!matched) needPush = false
    }
    if (needPush) {
      // We could already have document inside results, if query is created during processing of document create transaction and not yet handled on client.
      const pos = q.result.findDoc(doc._id)
      if (pos !== undefined) {
        if (optimistic) {
          q.pendingCreates.set(doc._id, true)
        }
        // No need to update, document already in results.
        needPush = false
      }
    }
    if (needPush) {
      // If query contains search we must check use fulltext
      if (q.query.$search != null && q.query.$search.length > 0) {
        const match = await this.client.findOne(q._class, { $search: q.query.$search, _id: doc._id }, q.options)
        if (match === undefined) return
        if (dropped()) return
        // Copy: the tx doc is shared between queries
        const source = match.$source
        if (source != null) {
          doc = { ...doc, $source: source } as unknown as Doc
        }
      }

      const stored = q.result.push(doc)
      if (optimistic) {
        markOptimisticCreate(stored)
        q.pendingCreates.set(doc._id, true)
      }
      if (count && q.options?.total === true) {
        q.total++
      }

      if (q.options?.sort !== undefined) {
        q.result.sort(q._class, q.options.sort, this.getHierarchy(), this.client.getModel())
      }

      if (q.options?.limit !== undefined && q.result.length > q.options.limit) {
        // Whatever leaves the window is held by this query no longer, and the clean pass only
        // walks the result - unregister it here or it stays in Refs forever.
        const popped = q.result.pop()
        if (popped !== undefined) {
          this.refs.updateDocuments(q, [popped], true)
        }
        const kept = popped?._id !== doc._id
        if (kept) {
          this.refs.updateDocuments(q, [stored])
        }
        if (kept || q.options?.total === true) {
          await this.callback(q, true)
        }
      } else {
        this.refs.updateDocuments(q, [stored])
        await this.callback(q, true)
      }
    }
  }

  private async callback (q: Query, bulkUpdate = false): Promise<void> {
    if (q.result instanceof Promise) {
      q.result = await q.result
    }

    const result = q.result

    if (!q.refsRegistered) {
      this.refs.updateDocuments(q, result.getDocs())
      q.refsRegistered = true
    }

    if (bulkUpdate) {
      this.queriesToUpdate.set(q.id, q)
    } else {
      this.queriesToUpdate.delete(q.id)
      for (const [id, callback] of q.callbacks.entries()) {
        callback(toFindResult(result.getResult(id), q.total))
      }
    }
  }

  private async handleDocAddRelation (q: Query, doc: Doc): Promise<void> {
    if (q.options?.associations === undefined) return
    if (doc._class !== core.class.Relation) return
    const relation = doc as Relation
    const assoc = findAssociation(q.options.associations, relation.association)
    if (assoc !== undefined) {
      if (q.result instanceof Promise) {
        q.result = await q.result
      }
      const res = await this.fillRelationDoc(q.result, q.result.getDocs(), q.options.associations, relation)
      if (res) {
        this.queriesToUpdate.set(q.id, q)
      }
    }
  }

  async fillRelationDoc (
    qRes: ResultArray,
    docs: WithLookup<Doc>[],
    associations: AssociationQuery[] | undefined,
    relation: Relation
  ): Promise<boolean> {
    if (associations === undefined) return false
    let result = false
    for (const assoc of associations) {
      if (assoc[0] === relation.association) {
        const association = this.getModel().findObject(assoc[0])
        if (association === undefined) continue
        const sourceId = assoc[1] === 1 ? relation.docA : relation.docB
        const targetId = assoc[1] === 1 ? relation.docB : relation.docA
        const direct = assoc[1] === 1
        for (const doc of docs) {
          if (doc._id === sourceId) {
            const nestedAssoc = assoc[2]
            const options: FindOptions<Doc> | undefined =
              nestedAssoc !== undefined
                ? {
                    associations: nestedAssoc
                  }
                : undefined
            const docToPush = await this.findOne(
              direct ? association.classB : association.classA,
              {
                _id: targetId
              },
              options
            )
            if (docToPush === undefined) continue
            doc.$associations ??= {}
            const key = direct ? 'b' : 'a'
            const arr = doc.$associations?.[`${assoc[0]}_${key}`] ?? []
            const exists = arr.findIndex((p) => p._id === docToPush._id)
            if (exists !== -1) {
              arr[exists] = docToPush
            } else {
              arr.push(docToPush)
            }
            doc.$associations[`${assoc[0]}_${key}`] = arr
            if (qRes.findDoc(doc._id) !== undefined) {
              qRes.updateDoc(doc, false)
            }
            result = true
          }
        }
      }
    }
    for (const assoc of associations) {
      if (assoc[2] !== undefined) {
        const key = assoc[1] === 1 ? 'b' : 'a'
        for (const doc of docs) {
          const arr = doc.$associations?.[`${assoc[0]}_${key}`] ?? []
          if (arr.length > 0) {
            const res = await this.fillRelationDoc(qRes, arr, assoc[2], relation)
            if (res) {
              result = true
              if (qRes.findDoc(doc._id) !== undefined) {
                qRes.updateDoc(doc, false)
              }
            }
          }
        }
      }
    }
    return result
  }

  private async handleDocAddLookup (q: Query, doc: Doc): Promise<void> {
    if (q.options?.lookup === undefined) return
    const lookup = q.options.lookup
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    let needCallback = false
    needCallback = this.proccesLookupAddDoc(q.result, lookup, doc)

    if (needCallback) {
      if (q.options?.sort !== undefined) {
        q.result.sort(q._class, q.options.sort, this.getHierarchy(), this.client.getModel())
      }
      await this.callback(q, true)
    }
  }

  private proccesLookupAddDoc (docs: ResultArray, lookup: Lookup<Doc>, doc: Doc): boolean {
    let needCallback = false
    const lookupWays = this.getLookupWays(lookup, doc._class)
    for (const lookupWay of lookupWays) {
      const [objWay, key, reverseLookupKey] = lookupWay
      for (const resDoc of docs.getDocs()) {
        const obj = getObjectValue(objWay, resDoc)
        if (obj === undefined) continue
        let value = getObjectValue('$lookup.' + key, obj)
        const reverseCheck = reverseLookupKey !== undefined && (doc as any)[reverseLookupKey] === obj._id
        if (value == null && reverseCheck) {
          value = []
          obj.$lookup[key] = value
          needCallback = true
          docs.updateDoc(resDoc, false)
        }
        if (Array.isArray(value)) {
          if (this.client.getHierarchy().isDerived(doc._class, core.class.AttachedDoc) && reverseCheck) {
            const idx = (value as Doc[]).findIndex((p) => p._id === doc._id)
            if (idx === -1) {
              value.push(doc)
            } else {
              value[idx] = doc
            }
            needCallback = true
            docs.updateDoc(resDoc, false)
          }
        } else {
          if (obj[key] === doc._id) {
            obj.$lookup[key] = doc
            needCallback = true
            docs.updateDoc(resDoc, false)
          }
        }
      }
    }
    return needCallback
  }

  protected async txRemoveDoc (tx: TxRemoveDoc<Doc>, docCache: Map<string, Doc>): Promise<TxResult> {
    this.settleEarlyCreate(tx.objectId)
    for (const queries of this.queries.entries()) {
      const isTx = this.client.getHierarchy().isDerived(queries[0], core.class.Tx)
      for (const q of queries[1].values()) {
        if (isTx) {
          // handle add since Txes are immutable
          // await this.handleDocAdd(q, tx, true, docCache)
          if (this.match(q, tx, q.options?.lookup !== undefined)) {
            await this.handleDocAdd(q, tx, true, docCache)
          }

          await this.handleDocAddLookup(q, tx)
          continue
        }
        await this.handleDocRemove(q, tx)
      }
    }
    return {}
  }

  private async handleDocRemove (q: Query, tx: TxRemoveDoc<Doc>): Promise<void> {
    q.pendingCreates.delete(tx.objectId)
    const h = this.client.getHierarchy()
    if (q._class === tx.objectClass || h.isDerived(q._class, tx.objectClass) || h.isDerived(tx.objectClass, q._class)) {
      if (q.result instanceof Promise) {
        q.result = await q.result
      }
      const index = q.result.getDocs().find((p) => p._id === tx.objectId)
      if (index !== undefined) {
        if (q.options?.limit !== undefined && q.options.limit === q.result.length && q.query._id !== tx.objectId) {
          await this.refresh(q)
          return
        }
        q.result.delete(index._id)
        this.refs.updateDocuments(q, [index], true)

        if (q.options?.total === true) {
          q.total--
        }
        await this.callback(q, true)
      }
    }
    await this.handleDocRemoveLookup(q, tx)
    await this.handleDocRemoveRelation(q, tx)
  }

  private async handleDocRemoveRelation (q: Query, tx: TxRemoveDoc<Doc>): Promise<void> {
    if (q.options?.associations === undefined) return
    if (tx.objectClass !== core.class.Relation) return
    await this.refresh(q)
  }

  private async handleDocRemoveLookup (q: Query, tx: TxRemoveDoc<Doc>): Promise<void> {
    if (q.options?.lookup === undefined) return
    let needCallback = false
    const lookupWays = this.getLookupWays(q.options.lookup, tx.objectClass)
    if (lookupWays.length === 0) return
    if (q.result instanceof Promise) {
      q.result = await q.result
    }
    for (const lookupWay of lookupWays) {
      const [objWay, key] = lookupWay
      const docs = q.result
      for (const doc of docs.getDocs()) {
        const obj = getObjectValue(objWay, doc)
        if (obj === undefined) continue
        const value = getObjectValue('$lookup.' + key, obj)
        if (value === undefined) continue
        if (Array.isArray(value)) {
          const index = value.findIndex((p) => p._id === tx.objectId)
          if (index !== -1) {
            value.splice(index, 1)
            needCallback = true
            docs.updateDoc(doc, false)
          }
        } else {
          if (value._id === tx.objectId) {
            obj.$lookup[key] = undefined
            needCallback = true
            docs.updateDoc(doc, false)
          }
        }
      }
    }
    if (needCallback) {
      if (q.options?.sort !== undefined) {
        q.result.sort(q._class, q.options.sort, this.getHierarchy(), this.client.getModel())
      }
      await this.callback(q, true)
    }
  }

  private getLookupWays (
    lookup: Lookup<Doc>,
    _class: Ref<Class<Doc>>,
    parent: string = ''
  ): [string, string, string?][] {
    const result: [string, string, string?][] = []
    const hierarchy = this.client.getHierarchy()
    if (lookup._id !== undefined) {
      for (const key of Object.keys(lookup._id)) {
        const value = (lookup._id as any)[key]
        const [valueClass, reverseLookupKey] = Array.isArray(value) ? value : [value, 'attachedTo']
        const clazz = hierarchy.isMixin(valueClass) ? hierarchy.getBaseClass(valueClass) : valueClass
        if (hierarchy.isDerived(_class, clazz)) {
          result.push([parent, key, reverseLookupKey])
        }
      }
    }
    for (const key in lookup) {
      if (key === '_id') continue
      const value = (lookup as any)[key]
      if (Array.isArray(value)) {
        const clazz = hierarchy.isMixin(value[0]) ? hierarchy.getBaseClass(value[0]) : value[0]
        if (hierarchy.isDerived(_class, clazz)) {
          result.push([parent, key])
        }
        const lookupKey = '$lookup.' + key
        const newParent = parent.length > 0 ? parent + '.' + lookupKey : lookupKey
        const nested = this.getLookupWays(value[1], _class, newParent)
        if (nested.length > 0) {
          result.push(...nested)
        }
      } else {
        const clazz = hierarchy.isMixin(value) ? hierarchy.getBaseClass(value) : value
        if (hierarchy.isDerived(_class, clazz)) {
          result.push([parent, key])
        }
      }
    }
    return result
  }

  async _tx (tx: Tx, docCache: Map<string, Doc>): Promise<TxResult> {
    switch (tx._class) {
      case core.class.TxCreateDoc:
        return await this.txCreateDoc(tx as TxCreateDoc<Doc>, docCache)
      case core.class.TxUpdateDoc:
        return await this.txUpdateDoc(tx as TxUpdateDoc<Doc>, docCache)
      case core.class.TxRemoveDoc:
        return await this.txRemoveDoc(tx as TxRemoveDoc<Doc>, docCache)
      case core.class.TxMixin:
        return await this.txMixin(tx as TxMixin<Doc, Doc>, docCache)
      case core.class.TxApplyIf:
        return await Promise.resolve([])
    }
    return {}
  }

  async tx (...txes: Tx[]): Promise<TxResult[]> {
    // Conservative across classes: lookups and predicates can depend on other documents.
    this.transactionRevision++
    const result: TxResult[] = []
    const docCache = new Map<string, Doc>()
    for (const tx of txes) {
      if (tx._class === core.class.TxWorkspaceEvent) {
        const evt = tx as TxWorkspaceEvent
        await this.checkUpdateEvents(evt)
        await this.changePrivateHandler(evt)
      }
      result.push(await this._tx(tx, docCache))
    }

    if (this.queriesToUpdate.size > 0) {
      const copy = new Map(this.queriesToUpdate)
      this.queriesToUpdate.clear()

      for (const q of copy.values()) {
        if (q.result instanceof Promise) {
          q.result = await q.result
        }
        const qr = q.result
        for (const [id, callback] of q.callbacks.entries()) {
          callback(toFindResult(qr.getResult(id), q.total))
        }
      }
    }
    return result
  }

  private async checkUpdateEvents (evt: TxWorkspaceEvent, trigger = true): Promise<void> {
    const h = this.client.getHierarchy()
    function hasClass (q: Query, classes: Ref<Class<Doc>>[]): boolean {
      return classes.includes(q._class) || classes.some((it) => h.isDerived(q._class, it) || h.isDerived(it, q._class))
    }
    if (evt.event === WorkspaceEvent.IndexingUpdate) {
      const indexingParam = evt.params as IndexingUpdateEvent
      for (const q of [...this.queue.values()]) {
        if (hasClass(q, indexingParam._class) && q.query.$search !== undefined) {
          if (!this.removeFromQueue(q)) {
            try {
              await this.refresh(q)
            } catch (err: any) {
              Analytics.handleError(err)
              console.error(err)
            }
          } else {
            this.removeQueue(q)
          }
        }
      }
      for (const v of this.queries.values()) {
        for (const q of v.values()) {
          if (hasClass(q, indexingParam._class) && q.query.$search !== undefined) {
            try {
              await this.refresh(q)
            } catch (err: any) {
              Analytics.handleError(err)
              console.error(err)
            }
          }
        }
      }
    }
    if (evt.event === WorkspaceEvent.BulkUpdate) {
      const params = evt.params as BulkUpdateEvent
      for (const q of [...this.queue.values()]) {
        if (hasClass(q, params._class)) {
          if (!this.removeFromQueue(q)) {
            try {
              await this.refresh(q)
            } catch (err: any) {
              Analytics.handleError(err)
              console.error(err)
            }
          } else {
            this.removeQueue(q)
          }
        }
      }
      for (const v of this.queries.values()) {
        for (const q of v.values()) {
          if (hasClass(q, params._class)) {
            try {
              await this.refresh(q)
            } catch (err: any) {
              Analytics.handleError(err)
              console.error(err)
            }
          }
        }
      }
    }
  }

  private async changePrivateHandler (evt: TxWorkspaceEvent): Promise<void> {
    if (evt.event === WorkspaceEvent.SecurityChange) {
      for (const q of [...this.queue.values()]) {
        if (typeof q.query.space !== 'string' || q.query.space === evt.objectSpace) {
          if (!this.removeFromQueue(q)) {
            try {
              await this.refresh(q)
            } catch (err: any) {
              Analytics.handleError(err)
              console.error(err)
            }
          } else {
            this.removeQueue(q)
          }
        }
      }
      for (const v of this.queries.values()) {
        for (const q of v.values()) {
          if (typeof q.query.space !== 'string' || q.query.space === evt.objectSpace) {
            try {
              await this.refresh(q)
            } catch (err: any) {
              Analytics.handleError(err)
              console.error(err)
            }
          }
        }
      }
    }
  }

  private async __updateLookup (q: Query, updatedDoc: WithLookup<Doc>, ops: any): Promise<void> {
    for (const key in ops) {
      if (!key.startsWith('$')) {
        if (q.options !== undefined) {
          const lookup = (q.options.lookup as any)?.[key]
          if (lookup !== undefined) {
            const lookupClass = getLookupClass(lookup)
            const nestedLookup = getNestedLookup(lookup)
            if (Array.isArray(ops[key])) {
              ;(updatedDoc.$lookup as any)[key] = await this.findAll(
                lookupClass,
                { _id: { $in: ops[key] } },
                { lookup: nestedLookup }
              )
            } else {
              ;(updatedDoc.$lookup as any)[key] = await this.findOne(
                lookupClass,
                { _id: ops[key] },
                { lookup: nestedLookup }
              )
            }
          }
        }
      } else {
        if (key === '$push') {
          const pops = ops[key] ?? {}
          for (const pkey of Object.keys(pops)) {
            if (q.options !== undefined) {
              const lookup = (q.options.lookup as any)?.[pkey]
              if (lookup !== undefined) {
                const lookupClass = getLookupClass(lookup)
                const nestedLookup = getNestedLookup(lookup)
                const pp = updatedDoc.$lookup as any
                if (pp[pkey] === undefined) {
                  pp[pkey] = []
                }
                if (Array.isArray(pops[pkey])) {
                  const pushData = await this.findAll(
                    lookupClass,
                    { _id: { $in: pops[pkey] } },
                    { lookup: nestedLookup }
                  )
                  pp[pkey].push(...pushData)
                } else {
                  const d = await this.findOne(lookupClass, { _id: pops[pkey] }, { lookup: nestedLookup })
                  if (d !== undefined) {
                    pp[pkey].push(d)
                  }
                }
              }
            }
          }
        } else if (key === '$pull') {
          const pops = ops[key] ?? {}
          for (const pkey of Object.keys(pops)) {
            if (q.options !== undefined) {
              const lookup = (q.options.lookup as any)?.[pkey]
              if (lookup !== undefined) {
                const pid = pops[pkey]
                const pp = updatedDoc.$lookup as any
                if (pp[pkey] === undefined) {
                  pp[pkey] = []
                }
                if (Array.isArray(pid)) {
                  pp[pkey] = pp[pkey].filter((it: Doc) => !pid.includes(it._id))
                } else {
                  pp[pkey] = pp[pkey].filter((it: Doc) => it._id !== pid)
                }
              }
            }
          }
        }
      }
    }
  }

  private async __updateDoc (q: Query, updatedDoc: WithLookup<Doc>, tx: TxUpdateDoc<Doc>): Promise<void> {
    if (q.result instanceof ResultArray) {
      q.result.clearLoadedModifiedOn(tx.objectId)
    }
    clearOptimisticCreate(updatedDoc)
    TxProcessor.updateDoc2Doc(updatedDoc, tx)

    const ops = {
      ...tx.operations,
      modifiedBy: tx.modifiedBy,
      modifiedOn: tx.modifiedOn
    }
    await this.__updateLookup(q, updatedDoc, ops)
  }

  private async sort (q: Query, tx: TxUpdateDoc<Doc> | TxMixin<Doc, Doc>): Promise<void> {
    const sort = q.options?.sort
    if (sort === undefined) return
    let needSort = sort.modifiedBy !== undefined || sort.modifiedOn !== undefined
    if (!needSort) needSort = this.checkNeedSort(sort, tx)

    if (needSort) {
      if (q.result instanceof Promise) {
        q.result = await q.result
      }
      q.result.sort(q._class, sort, this.getHierarchy(), this.client.getModel())
    }
  }

  private checkNeedSort (sort: SortingQuery<Doc>, tx: TxUpdateDoc<Doc> | TxMixin<Doc, Doc>): boolean {
    const ops =
      tx._class === core.class.TxMixin
        ? (tx as TxMixin<Doc, Doc>).attributes
        : ((tx as TxUpdateDoc<Doc>).operations as any)
    for (const key in ops) {
      if (key.startsWith('$')) {
        for (const opKey in ops[key]) {
          if (opKey in sort) return true
        }
      } else {
        if (key in sort) return true
      }
    }
    return false
  }

  private async updatedDocCallback (q: Query, res: ResultArray, updatedDoc: Doc | undefined): Promise<void> {
    if (q.options?.limit !== undefined && res.length > q.options.limit) {
      if (updatedDoc === undefined) {
        await this.refresh(q)
        return
      }
      if (res.getDocs()[q.options?.limit]._id === updatedDoc._id) {
        await this.refresh(q)
        return
      }
      const popped = res.pop()
      if (popped !== undefined) {
        this.refs.updateDocuments(q, [popped], true)
      }
      if (popped?._id !== updatedDoc._id) {
        await this.callback(q, true)
      }
    } else {
      await this.callback(q, true)
    }
  }
}

function getNestedLookup (lookup: Ref<Class<Doc>> | [Ref<Class<Doc>>, Lookup<Doc>]): Lookup<Doc> | undefined {
  return Array.isArray(lookup) ? lookup[1] : undefined
}

function getLookupClass (lookup: Ref<Class<Doc>> | [Ref<Class<Doc>>, Lookup<Doc>]): Ref<Class<Doc>> {
  return Array.isArray(lookup) ? lookup[0] : lookup
}

function findAssociation (
  associations: AssociationQuery[],
  association: Ref<Association>
): AssociationQuery | undefined {
  for (const assoc of associations) {
    if (assoc[0] === association) return assoc
  }
  for (const assoc of associations) {
    if (assoc[2] !== undefined) {
      const res = findAssociation(assoc[2], association)
      if (res !== undefined) {
        return assoc
      }
    }
  }
}
