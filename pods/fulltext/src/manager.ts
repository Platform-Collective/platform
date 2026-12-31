import type {
  Doc,
  MeasureContext,
  Space,
  Tx,
  TxCreateDoc,
  TxCUD,
  TxDomainEvent,
  Version,
  WorkspaceInfoWithStatus,
  WorkspaceUuid
} from '@hcengineering/core'
import core, { Hierarchy, systemAccountUuid, TxProcessor, versionToString } from '@hcengineering/core'
import { getAccountClient, getTransactorEndpoint } from '@hcengineering/server-client'
import {
  createContentAdapter,
  QueueTopic,
  QueueWorkspaceEvent,
  workspaceEvents,
  getDeadletterTopic,
  type ConsumerControl,
  type ConsumerHandle,
  type ConsumerMessage,
  type ContentTextAdapter,
  type FullTextAdapter,
  type FulltextListener,
  type PlatformQueue,
  type PlatformQueueProducer,
  type QueueWorkspaceMessage,
  type QueueWorkspaceReindexMessage,
  type StorageAdapter
} from '@hcengineering/server-core'
import { type QueueSourced, type FulltextDBConfiguration } from '@hcengineering/server-indexer'
import { generateToken } from '@hcengineering/server-token'
import { type Event } from '@hcengineering/communication-sdk-types'
import { getWorkspaceClient as getHulylakeClient } from '@hcengineering/hulylake-client'

import { WorkspaceIndexer } from './workspace'

const closeTimeout = 5 * 60 * 1000

export class WorkspaceManager {
  indexers = new Map<string, WorkspaceIndexer | Promise<WorkspaceIndexer>>()

  restoring = new Set<WorkspaceUuid>()
  sysHierarchy = new Hierarchy()

  workspaceConsumer?: ConsumerHandle

  fulltextConsumer?: ConsumerHandle
  txConsumer?: ConsumerHandle
  txDeadLetterProducer?: PlatformQueueProducer<TxCUD<Doc> | TxDomainEvent<QueueSourced<Event>>>

  constructor (
    readonly ctx: MeasureContext,
    readonly model: Tx[],
    private readonly opt: {
      queue: PlatformQueue
      dbURL: string
      hulylakeUrl: string
      config: FulltextDBConfiguration
      externalStorage: StorageAdapter
      elasticIndexName: string
      serverSecret: string
      accountsUrl: string
      listener?: FulltextListener
    }
  ) {
    for (const tx of model) {
      this.sysHierarchy.tx(tx)
    }
    this.supportedVersion = TxProcessor.createDoc2Doc(
      model.find(
        (it) => TxProcessor.isExtendsCUD(it._class) && (it as TxCUD<Doc>).objectClass === core.class.Version
      ) as TxCreateDoc<Version>
    )
    this.fulltextProducer = this.opt.queue.getProducer<QueueWorkspaceMessage>(this.ctx, QueueTopic.Fulltext)
  }

  shutdownInterval: any

  contentAdapter!: ContentTextAdapter

  fulltextAdapter!: FullTextAdapter

  fulltextProducer!: PlatformQueueProducer<QueueWorkspaceMessage>

  txInformer: any

  supportedVersion: Version

  async startIndexer (): Promise<void> {
    this.contentAdapter = await this.ctx.with('create content adapter', {}, (ctx) =>
      createContentAdapter(this.opt.config.contentAdapters, this.opt.config.defaultContentAdapter)
    )
    this.fulltextAdapter = await this.opt.config.fulltextAdapter.factory(this.opt.config.fulltextAdapter.url)

    let adapterInitialized = false
    while (!adapterInitialized) {
      adapterInitialized = await this.fulltextAdapter.initMapping(this.ctx)
      if (!adapterInitialized) {
        this.ctx.warn('Failed to initialize indexer mapping, retrying in 5 s')
        await new Promise((resolve) => setTimeout(resolve, 5000))
      }
    }

    this.shutdownInterval = setInterval(() => {
      for (const [k, v] of [...this.indexers.entries()]) {
        if (v instanceof Promise) {
          continue
        }
        if (Date.now() - v.lastUpdate > closeTimeout) {
          this.indexers.delete(k)
          void v.close()
        }
      }
    }, closeTimeout) // Every 5 minutes we should close unused indexes.

    this.workspaceConsumer = this.opt.queue.createConsumer<QueueWorkspaceMessage>(
      this.ctx,
      QueueTopic.Workspace,
      this.opt.queue.getClientId(),
      async (ctx, msg, control) => {
        await this.processWorkspaceEvent(ctx, msg, control)
      }
    )

    this.fulltextConsumer = this.opt.queue.createConsumer<QueueWorkspaceMessage>(
      this.ctx,
      QueueTopic.Fulltext,
      this.opt.queue.getClientId(),
      async (ctx, msg, control) => {
        await this.processFulltextEvent(msg, control)
      }
    )

    let txMessages: number = 0
    this.txConsumer = this.opt.queue.createConsumer<TxCUD<Doc> | TxDomainEvent<QueueSourced<Event>>>(
      this.ctx,
      QueueTopic.Tx,
      this.opt.queue.getClientId(),
      async (ctx, msg, control) => {
        clearTimeout(this.txInformer)
        this.txInformer = setTimeout(() => {
          this.ctx.info('tx message', { count: txMessages })
          txMessages = 0
        }, 5000)

        txMessages += 1

        await this.processTransactions(msg, control)
      }
    )

    this.txDeadLetterProducer = this.opt.queue.getProducer<TxCUD<Doc> | TxDomainEvent<QueueSourced<Event>>>(
      this.ctx,
      getDeadletterTopic(QueueTopic.Tx)
    )
  }

  private async processTransactions (
    m: ConsumerMessage<TxCUD<Doc<Space>> | TxDomainEvent<QueueSourced<Event>>>,
    control: ConsumerControl
  ): Promise<void> {
    try {
      const ws = m.workspace

      let token: string
      try {
        token = generateToken(systemAccountUuid, ws, { service: 'fulltext' })
      } catch (err: any) {
        this.ctx.error('Error generating token', { err, systemAccountUuid, ws })
        throw err
      }

      await this.withIndexer(this.ctx, ws, token, true, async (indexer) => {
        await indexer.fulltext.processTransactions(this.ctx, [m.value], control)
      })
    } catch (err: any) {
      if (this.txDeadLetterProducer !== undefined) {
        await this.txDeadLetterProducer.send(this.ctx, m?.workspace ?? 'N/A', [m.value])
      } else {
        this.ctx.error('Could not send failed transaction to dead letter queue - no producer available', { m })
      }
      this.ctx.error('Could not process transactions', { err, m })
    }
  }

  private async processWorkspaceEvent (
    ctx: MeasureContext,
    m: ConsumerMessage<QueueWorkspaceMessage>,
    control: ConsumerControl
  ): Promise<void> {
    const ws = m.workspace
    const mm = m.value

    this.ctx.info('workspace event', { type: mm.type, workspace: ws, restoring: Array.from(this.restoring) })
    let token: string
    try {
      token = generateToken(systemAccountUuid, ws, { service: 'fulltext' })
    } catch (err: any) {
      this.ctx.error('Error generating token', { err, systemAccountUuid, ws })
      return
    }

    if (mm.type === QueueWorkspaceEvent.Restoring) {
      this.restoring.add(ws)
      await this.closeWorkspace(ws)
    } else if (
      mm.type === QueueWorkspaceEvent.Created ||
      mm.type === QueueWorkspaceEvent.Restored ||
      mm.type === QueueWorkspaceEvent.FullReindex
    ) {
      if (mm.type === QueueWorkspaceEvent.Restored) {
        this.restoring.delete(ws)
      }

      if (this.restoring.has(ws)) {
        // Ignore fulltext in case of restoring
        return
      }
      await this.fulltextProducer.send(ctx, ws, [workspaceEvents.fullReindex()])
    } else if (mm.type === QueueWorkspaceEvent.Reindex) {
      // Migrations request a partial reindex (`client.reindex(domain, classes)`) on the workspace topic;
      // it is done by the fulltext consumer, so hand it on unless the workspace is being restored.
      if (this.restoring.has(ws)) {
        return
      }
      const mmd = mm as QueueWorkspaceReindexMessage
      await this.fulltextProducer.send(ctx, ws, [workspaceEvents.reindex(mmd.domain, mmd.classes)])
    } else if (
      mm.type === QueueWorkspaceEvent.Deleted ||
      mm.type === QueueWorkspaceEvent.Archived ||
      mm.type === QueueWorkspaceEvent.ClearIndex
    ) {
      const workspaceInfo = await this.getWorkspaceInfo(this.ctx, token)
      if (workspaceInfo !== undefined) {
        await this.fulltextAdapter.clean(
          this.ctx,
          (workspaceInfo.dataId as unknown as WorkspaceUuid) ?? workspaceInfo.uuid
        )
      }
    } else if (mm.type === QueueWorkspaceEvent.Upgraded) {
      this.ctx.warn('Upgraded', this.supportedVersion)
      await this.closeWorkspace(ws)
    }
  }

  private async processFulltextEvent (
    m: ConsumerMessage<QueueWorkspaceMessage>,
    control: ConsumerControl
  ): Promise<void> {
    const ws = m.workspace
    const mm = m.value

    this.ctx.info('fulltext event', { type: mm.type, workspace: ws, restoring: Array.from(this.restoring) })
    let token: string
    try {
      token = generateToken(systemAccountUuid, ws, { service: 'fulltext' })
    } catch (err: any) {
      this.ctx.error('Error generating token', { err, systemAccountUuid, ws })
      return
    }

    if (mm.type === QueueWorkspaceEvent.FullReindex) {
      await this.withIndexer(this.ctx, ws, token, true, async (indexer) => {
        await indexer.dropWorkspace()
        const toIndex = await indexer.getIndexClassess()
        let failedDomains = 0
        this.ctx.info('reindex starting full', { workspace: ws })
        await this.ctx.with(
          'reindex-workspace',
          {},
          async (ctx) => {
            for (const { domain, classes } of toIndex) {
              await control.heartbeat()
              try {
                await indexer.reindex(ctx, domain, classes, control)
              } catch (err: any) {
                // A domain failure must not replay the destructive workspace drop via Kafka retries.
                failedDomains++
                ctx.error('failed to reindex domain', { err, workspace: ws, domain })
              }
            }
          },
          { workspace: ws }
        )
        if (failedDomains > 0) {
          this.ctx.error('reindex full failed', { workspace: ws, failedDomains })
        } else {
          this.ctx.info('reindex full done', { workspace: ws })
        }
      })
    } else if (mm.type === QueueWorkspaceEvent.Reindex) {
      const mmd = mm as QueueWorkspaceReindexMessage
      if (!this.restoring.has(ws)) {
        await this.withIndexer(this.ctx, ws, token, true, async (indexer) => {
          try {
            await indexer.reindex(this.ctx, mmd.domain, mmd.classes, control)
          } catch (err: any) {
            // Leave the failure visible without blocking subsequent fulltext messages indefinitely.
            this.ctx.error('failed to reindex domain', { err, workspace: ws, domain: mmd.domain })
          }
        })
      }
    }
  }

  public async getWorkspaceInfo (ctx: MeasureContext, token?: string): Promise<WorkspaceInfoWithStatus | undefined> {
    const accountClient = getAccountClient(token)
    try {
      return await accountClient.getWorkspaceInfo(false)
    } catch (err: any) {
      ctx.error('Workspace not available for token', { err })
      return undefined
    }
  }

  async getTransactorAPIEndpoint (token: string): Promise<string | undefined> {
    return (await getTransactorEndpoint(token, 'internal')).replace('wss://', 'https://').replace('ws://', 'http://')
  }

  async createIndexer (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    token: string | undefined
  ): Promise<WorkspaceIndexer> {
    while (true) {
      const workspaceInfo = await this.getWorkspaceInfo(ctx, token)
      if (workspaceInfo === undefined) {
        throw new Error('Workspace not found')
      }
      if (
        workspaceInfo.versionMajor !== this.supportedVersion.major ||
        workspaceInfo.versionMinor !== this.supportedVersion.minor ||
        workspaceInfo.versionPatch !== this.supportedVersion.patch
      ) {
        ctx.warn('wrong version', {
          workspace,
          version: versionToString({
            major: workspaceInfo.versionMajor,
            minor: workspaceInfo.versionMinor,
            patch: workspaceInfo.versionPatch
          }),
          supportedVersion: this.supportedVersion
        })
        if (workspaceInfo.processingAttemps < 4) {
          await new Promise((resolve) => setTimeout(resolve, 10000))
          continue
        }
        throw new Error('Workspace limit reached')
      }
      ctx.warn('indexer created', { workspace })
      return await WorkspaceIndexer.create(
        ctx,
        this.model,
        {
          uuid: workspace,
          dataId: workspaceInfo.dataId,
          url: workspaceInfo.url
        },
        this.opt.dbURL,
        this.opt.externalStorage,
        this.fulltextAdapter,
        this.contentAdapter,
        getHulylakeClient(this.opt.hulylakeUrl, workspace, token ?? ''),
        (token) => this.getTransactorAPIEndpoint(token),
        this.opt.listener
      )
    }
  }

  async withIndexer (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    token: string | undefined,
    create: boolean = false,
    op: (indexer: WorkspaceIndexer) => Promise<void>
  ): Promise<boolean> {
    for (;;) {
      while (this.restoring.has(workspace)) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      let entry = this.indexers.get(workspace)
      if (entry === undefined && create) {
        entry = this.createIndexer(ctx, workspace, token)
        this.indexers.set(workspace, entry)
      }
      if (entry === undefined) return false

      let indexer: WorkspaceIndexer
      try {
        indexer = entry instanceof Promise ? await entry : entry
      } catch (err: unknown) {
        if (this.indexers.get(workspace) === entry) this.indexers.delete(workspace)
        return false
      }

      const current = this.indexers.get(workspace)
      if (current !== entry && current !== indexer) continue

      this.indexers.set(workspace, indexer)
      await indexer.doOperation(op)
      return true
    }
  }

  async shutdown (deleteTopics: boolean = false): Promise<void> {
    clearInterval(this.shutdownInterval)
    clearTimeout(this.txInformer)
    await this.txConsumer?.close()
    await this.workspaceConsumer?.close()
    await this.fulltextConsumer?.close()
    await this.fulltextProducer.close()

    for (const v of this.indexers.values()) {
      if (v instanceof Promise) {
        const d = await v
        await d.close()
      } else {
        await v.close()
      }
    }
    if (deleteTopics) {
      await this.opt.queue.deleteTopics()
    }
    await this.fulltextAdapter.close()
  }

  async closeWorkspace (workspace: WorkspaceUuid): Promise<void> {
    const entry = this.indexers.get(workspace)
    if (entry === undefined) return

    this.indexers.delete(workspace)
    const indexer = await entry
    await indexer.close()
  }
}
