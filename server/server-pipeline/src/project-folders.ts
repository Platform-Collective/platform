// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  TxProcessor,
  type Class,
  type Doc,
  type DocumentQuery,
  type Domain,
  type FindResult,
  type TxApplyIf,
  type TxCUD,
  RateLimiter,
  TxFactory,
  generateId,
  type DomainParams,
  type DomainResult,
  type MeasureContext,
  type OperationDomain,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type WorkspaceUuid
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import {
  BaseMiddleware,
  type DbAdapter,
  type Middleware,
  type PipelineContext,
  type ServerFindOptions,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import tracker, { type Project } from '@hcengineering/tracker'
import workbench, {
  DOMAIN_PROJECT_FOLDER,
  PROJECT_FOLDER_OPERATION,
  PROJECT_FOLDERS_CONFIGURATION,
  indexProjectFolders,
  projectFolderPath,
  type FolderProjectPlacement,
  type FolderProjectReference,
  type ProjectFolder,
  type ProjectFolderConflict,
  type ProjectFolderTree
} from '@hcengineering/workbench'
import { createHash } from 'node:crypto'

function forbidden (): never {
  throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
}

export function canReadProjectFolders (role: AccountRole): boolean {
  return role === AccountRole.User || canManageProjectFolders(role)
}

function canManageProjectFolders (role: AccountRole): boolean {
  return role === AccountRole.Owner || role === AccountRole.Maintainer || role === AccountRole.Admin
}

function requestId<T extends ProjectFolder | Space> (value: unknown): Ref<T> {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) return forbidden()
  return value as Ref<T>
}

function requestParent (value: unknown): Ref<ProjectFolder> | null {
  return value === null ? null : requestId<ProjectFolder>(value)
}

export function validateFolderParent (
  folders: ReadonlyMap<Ref<ProjectFolder>, Pick<ProjectFolder, 'parent'>>,
  parent: Ref<ProjectFolder> | null,
  moving?: Ref<ProjectFolder>
): void {
  const visited = new Set<Ref<ProjectFolder>>()
  while (parent !== null) {
    if (parent === moving || visited.has(parent) || visited.size >= 10000) return forbidden()
    visited.add(parent)
    const folder = folders.get(parent)
    if (folder === undefined) return forbidden()
    parent = folder.parent
  }
}

function publicFolderIds (
  folders: ReadonlyMap<Ref<ProjectFolder>, Pick<ProjectFolder, 'parent' | 'private'>>
): Set<Ref<ProjectFolder>> {
  const resolved = new Map<Ref<ProjectFolder>, boolean>()
  for (const id of folders.keys()) {
    const path = new Set<Ref<ProjectFolder>>()
    let current: Ref<ProjectFolder> | null = id
    let visible = true
    while (current !== null) {
      const known = resolved.get(current)
      if (known !== undefined) {
        visible = known
        break
      }
      const folder = folders.get(current)
      if (folder === undefined || folder.private === true || path.has(current) || path.size >= 10000) {
        visible = false
        break
      }
      path.add(current)
      current = folder.parent
    }
    for (const ancestor of path) resolved.set(ancestor, visible)
    resolved.set(id, visible)
  }
  return new Set([...resolved].filter(([, visible]) => visible).map(([id]) => id))
}

function folderPath (folders: ReadonlyMap<Ref<ProjectFolder>, ProjectFolder>, id: Ref<ProjectFolder>): string {
  return projectFolderPath(folders, id)
    .map(({ name }) => name)
    .join(' / ')
}

function destinationConflict (
  folders: ReadonlyMap<Ref<ProjectFolder>, ProjectFolder>,
  destination: Ref<ProjectFolder> | null,
  expected: unknown,
  publicIds: ReadonlySet<Ref<ProjectFolder>>
): ProjectFolderConflict | undefined {
  if (destination === null) return
  if (typeof expected !== 'boolean') return forbidden()
  const isPublic = publicIds.has(destination)
  if (expected !== isPublic) {
    return { conflict: 'destination', isPublic, path: folderPath(folders, destination) }
  }
}

function folderRevision (
  folder: Pick<ProjectFolder, 'name' | 'parent' | 'rank' | 'private'>,
  isPublic: boolean
): string {
  return createHash('sha256')
    .update(JSON.stringify([folder.name, folder.parent, folder.rank, folder.private === true, isPublic]))
    .digest('hex')
}

function placementId (projectId: Ref<Space>): Ref<FolderProjectPlacement> {
  return `home:${projectId}` as Ref<FolderProjectPlacement>
}

function referenceId (projectId: Ref<Space>, folderId: Ref<ProjectFolder>): Ref<FolderProjectReference> {
  const hash = createHash('sha256')
    .update(JSON.stringify([projectId, folderId]))
    .digest('hex')
  return `reference:${hash}` as Ref<FolderProjectReference>
}

/** Only this request handler reads or changes the isolated organization domain. */
export class ProjectFoldersMiddleware extends BaseMiddleware {
  private readonly writes = new RateLimiter(1)

  static async create (_ctx: MeasureContext, context: PipelineContext, next?: Middleware): Promise<Middleware> {
    return new ProjectFoldersMiddleware(context, next)
  }

  override async domainRequest (
    ctx: MeasureContext<SessionData>,
    domain: OperationDomain,
    params: DomainParams
  ): Promise<DomainResult> {
    if (domain !== PROJECT_FOLDER_OPERATION) return await this.provideDomainRequest(ctx, domain, params)
    const { account, workspace } = ctx.contextData
    if (workspace.uuid !== this.context.workspace.uuid) return forbidden()
    const enabled = this.context.modelDb.findObject(PROJECT_FOLDERS_CONFIGURATION)?.enabled === true
    if (!enabled) {
      if (params.findTree === true) return { domain, value: null }
      return forbidden()
    }
    if (params.findTree === true) {
      return { domain, value: canReadProjectFolders(account.role) ? await this.readTree(ctx, workspace.uuid) : null }
    }
    if (!canManageProjectFolders(account.role)) return forbidden()
    const value = await this.writes.exec(async () => {
      if (this.context.modelDb.findObject(PROJECT_FOLDERS_CONFIGURATION)?.enabled !== true) return forbidden()
      return await this.mutate(ctx, workspace.uuid, params)
    })
    return { domain, value }
  }

  override async findAll<T extends Doc> (
    ctx: MeasureContext<SessionData>,
    objectClass: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: ServerFindOptions<T>
  ): Promise<FindResult<T>> {
    if (this.isFolderClass(objectClass)) return forbidden()
    const pending: unknown[] = [options?.lookup]
    const seen = new Set<object>()
    while (pending.length > 0) {
      const value = pending.pop()
      if (typeof value === 'string' && this.isFolderClass(value as Ref<Class<Doc>>)) return forbidden()
      if (value !== null && typeof value === 'object' && !seen.has(value)) {
        seen.add(value)
        for (const entry of Object.values(value)) pending.push(entry)
      }
    }
    return await this.provideFindAll(ctx, objectClass, query, options)
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    for (const tx of txes) {
      const operations = tx._class === core.class.TxApplyIf ? (tx as TxApplyIf).txes : [tx]
      if (
        operations.some(
          (operation) =>
            TxProcessor.isExtendsCUD(operation._class) && this.isFolderClass((operation as TxCUD<Doc>).objectClass)
        )
      ) {
        return forbidden()
      }
    }
    return await this.provideTx(ctx, txes)
  }

  override async groupBy<T, P extends Doc> (
    ctx: MeasureContext<SessionData>,
    domain: Domain,
    field: string,
    query?: DocumentQuery<P>
  ): Promise<Map<T, number>> {
    if (domain === DOMAIN_PROJECT_FOLDER) return forbidden()
    return await this.provideGroupBy(ctx, domain, field, query)
  }

  private isFolderClass (objectClass: Ref<Class<Doc>>): boolean {
    return this.context.hierarchy.findDomain(objectClass) === DOMAIN_PROJECT_FOLDER
  }

  private adapter (): DbAdapter {
    const adapter = this.context.adapterManager?.getAdapter(DOMAIN_PROJECT_FOLDER, true)
    if (adapter === undefined) throw new Error('Project folder storage is unavailable')
    return adapter
  }

  private async readTree (ctx: MeasureContext<SessionData>, workspace: WorkspaceUuid): Promise<ProjectFolderTree> {
    const adapter = this.adapter()
    const { hierarchy, head } = this.context
    // Resolve projects through the ordinary access-controlled pipeline before returning references or home IDs.
    const projects = hierarchy.hasClass(tracker.class.Project)
      ? await head?.findAll(ctx, tracker.class.Project, {}, { projection: { _id: 1 } })
      : []
    const visible: Array<Ref<Space>> = projects?.map((project) => project._id) ?? []

    const visibleIds = new Set(visible)
    const structure = await adapter.rawFindAll<Doc>(DOMAIN_PROJECT_FOLDER, { workspace })
    const allFolders = structure.filter((doc): doc is ProjectFolder => doc._class === workbench.class.ProjectFolder)
    const canManage = canManageProjectFolders(ctx.contextData.account.role)
    const publicIds = publicFolderIds(new Map(allFolders.map((folder) => [folder._id, folder])))
    const folders = canManage ? allFolders : allFolders.filter(({ _id }) => publicIds.has(_id))
    const references = structure.filter(
      (doc): doc is FolderProjectReference =>
        doc._class === workbench.class.FolderProjectReference &&
        visibleIds.has((doc as FolderProjectReference).projectId)
    )
    const placements = structure.filter(
      (doc): doc is FolderProjectPlacement =>
        doc._class === workbench.class.FolderProjectPlacement &&
        visibleIds.has((doc as FolderProjectPlacement).projectId)
    )
    const folderIds = new Set(folders.map((folder) => folder._id))
    return {
      folders: folders.map((folder) => ({
        _id: folder._id,
        name: folder.name,
        parent: folder.parent,
        rank: folder.rank,
        private: folder.private === true,
        ...(canManage
          ? { revision: folderRevision(folder, publicIds.has(folder._id)), isPublic: publicIds.has(folder._id) }
          : {})
      })),
      placements: placements.map(({ projectId, homeFolder }) => ({
        projectId,
        homeFolder: homeFolder !== null && folderIds.has(homeFolder) ? homeFolder : null
      })),
      references: references
        .filter(({ folderId }) => folderIds.has(folderId))
        .map(({ projectId, folderId }) => ({ projectId, folderId })),
      unassigned: `unassigned:${workspace}` as Ref<ProjectFolder>,
      canManage
    }
  }

  private async mutate (
    ctx: MeasureContext<SessionData>,
    workspace: WorkspaceUuid,
    params: DomainParams
  ): Promise<string | ProjectFolderConflict> {
    const adapter = this.adapter()
    const folders = new Map(
      (await adapter.findAll(ctx, workbench.class.ProjectFolder, { workspace })).map((folder) => [folder._id, folder])
    )
    const factory = new TxFactory(ctx.contextData.account.primarySocialId)
    const space = core.space.Workspace

    if (params.op === 'saveFolder') {
      const parent = requestParent(params.parent)
      const id = params.folderId === undefined ? generateId<ProjectFolder>() : requestId<ProjectFolder>(params.folderId)
      const folder = folders.get(id)
      const publicIds = publicFolderIds(folders)
      if (
        params.folderId !== undefined &&
        (folder === undefined || params.revision !== folderRevision(folder, publicIds.has(id)))
      ) {
        return forbidden()
      }
      validateFolderParent(folders, parent, id)
      const conflict = destinationConflict(folders, parent, params.expectedDestinationPublic, publicIds)
      if (conflict !== undefined) return conflict
      const name = typeof params.name === 'string' ? params.name.trim() : ''
      if (name.length === 0 || name.length > 160) return forbidden()
      if (params.private !== undefined && typeof params.private !== 'boolean') return forbidden()
      const fields = { name, private: params.private === undefined ? folder?.private === true : params.private }
      let rank =
        typeof params.rank === 'string' && /^[a-z0-9]{1,32}$/.test(params.rank)
          ? params.rank
          : (folder?.rank ?? Date.now().toString(36))
      const peerRanks = new Map<Ref<ProjectFolder>, string>()
      const position: unknown = params.position
      if (position !== undefined) {
        const siblings = (indexProjectFolders([...folders.values()]).get(parent) ?? []).filter(({ _id }) => _id !== id)
        if (
          typeof position !== 'number' ||
          !Number.isInteger(position) ||
          position < 1 ||
          position > siblings.length + 1
        ) {
          return forbidden()
        }
        rank = String(position).padStart(10, '0')
        for (const [index, sibling] of siblings.entries()) {
          const siblingRank = String(index + (index + 1 < position ? 1 : 2)).padStart(10, '0')
          if (sibling.rank !== siblingRank) {
            peerRanks.set(sibling._id, siblingRank)
          }
        }
      }
      const tx =
        folder === undefined
          ? factory.createTxCreateDoc(workbench.class.ProjectFolder, space, { ...fields, workspace, parent, rank }, id)
          : factory.createTxUpdateDoc(workbench.class.ProjectFolder, space, id, { ...fields, parent, rank })
      const peers = [...peerRanks].map(([peerId, peerRank]) =>
        factory.createTxUpdateDoc(workbench.class.ProjectFolder, space, peerId, { rank: peerRank })
      )
      await adapter.tx(ctx, ...peers, tx)
      const saved = await adapter.findAll(ctx, workbench.class.ProjectFolder, {
        _id: { $in: [id, ...peerRanks.keys()] },
        workspace
      })
      const savedById = new Map(saved.map((entry) => [entry._id, entry]))
      const edited = savedById.get(id)
      if (
        edited === undefined ||
        folderRevision(edited, false) !== folderRevision({ ...fields, parent, rank }, false) ||
        [...peerRanks].some(([peerId, peerRank]) => savedById.get(peerId)?.rank !== peerRank)
      ) {
        throw new Error('Project folder could not be saved')
      }
      return id
    }

    const folderId = requestParent(params.folderId)
    if (folderId !== null && !folders.has(folderId)) return forbidden()
    if (params.op === 'deleteFolder' && folderId !== null) {
      const deleted = folders.get(folderId)
      if (
        deleted === undefined ||
        params.revision !== folderRevision(deleted, publicFolderIds(folders).has(folderId))
      ) {
        return forbidden()
      }
      const parent = deleted.parent
      validateFolderParent(folders, parent, folderId)
      await this.deleteFolder(ctx, workspace, folderId, parent, deleted.private === true, folders, factory)
      return folderId
    }

    const projectId = requestId<Project>(params.projectId)
    const projects = await this.context.head?.findAll(ctx, tracker.class.Project, { _id: projectId })
    if (projects?.length !== 1) return forbidden()
    if (params.op === 'setHome') {
      const id = placementId(projectId)
      const expectedHome = requestParent(params.expectedHome)
      const [existing] = await adapter.findAll(ctx, workbench.class.FolderProjectPlacement, { _id: id, workspace })
      const currentHome = existing?.homeFolder ?? null
      if (currentHome === folderId) return projectId
      if (currentHome !== expectedHome) {
        return { conflict: 'home', currentHome, path: currentHome === null ? null : folderPath(folders, currentHome) }
      }
      validateFolderParent(folders, folderId)
      const conflict = destinationConflict(
        folders,
        folderId,
        params.expectedDestinationPublic,
        publicFolderIds(folders)
      )
      if (conflict !== undefined) return conflict
      const tx =
        existing === undefined
          ? factory.createTxCreateDoc(
              workbench.class.FolderProjectPlacement,
              space,
              { workspace, projectId, homeFolder: folderId },
              id
            )
          : factory.createTxUpdateDoc(workbench.class.FolderProjectPlacement, space, id, { homeFolder: folderId })
      await adapter.tx(ctx, tx)
      const [saved] = await adapter.findAll(ctx, workbench.class.FolderProjectPlacement, { _id: id, workspace })
      if (saved === undefined || saved.homeFolder !== folderId) throw new Error('Project home could not be saved')
      return projectId
    }
    if ((params.op === 'addReference' || params.op === 'removeReference') && folderId !== null) {
      const id = referenceId(projectId, folderId)
      const [existing] = await adapter.findAll(ctx, workbench.class.FolderProjectReference, { _id: id, workspace })
      const add = params.op === 'addReference'
      if (add === (existing !== undefined)) return projectId
      if (add) {
        validateFolderParent(folders, folderId)
        const conflict = destinationConflict(
          folders,
          folderId,
          params.expectedDestinationPublic,
          publicFolderIds(folders)
        )
        if (conflict !== undefined) return conflict
      }
      const tx = add
        ? factory.createTxCreateDoc(
            workbench.class.FolderProjectReference,
            space,
            { workspace, folderId, projectId },
            id
          )
        : factory.createTxRemoveDoc(workbench.class.FolderProjectReference, space, id)
      await adapter.tx(ctx, tx)
      const [saved] = await adapter.findAll(ctx, workbench.class.FolderProjectReference, { _id: id, workspace })
      if (add !== (saved !== undefined)) throw new Error('Project shortcut could not be saved')
      return projectId
    }
    return forbidden()
  }

  private async deleteFolder (
    ctx: MeasureContext<SessionData>,
    workspace: WorkspaceUuid,
    folderId: Ref<ProjectFolder>,
    parent: Ref<ProjectFolder> | null,
    isPrivate: boolean,
    folders: ReadonlyMap<Ref<ProjectFolder>, ProjectFolder>,
    factory: TxFactory
  ): Promise<void> {
    const adapter = this.adapter()
    const space = core.space.Workspace
    const children = [...folders.values()].filter((folder) => folder.parent === folderId)
    const homes = await adapter.findAll(ctx, workbench.class.FolderProjectPlacement, {
      workspace,
      homeFolder: folderId
    })
    const links = await adapter.findAll(ctx, workbench.class.FolderProjectReference, { workspace, folderId })
    const promotions: Tx[] = [
      ...children.map(({ _id }) =>
        factory.createTxUpdateDoc(workbench.class.ProjectFolder, space, _id, {
          parent,
          ...(isPrivate ? { private: true } : {})
        })
      ),
      ...homes.map(({ _id }) =>
        factory.createTxUpdateDoc(workbench.class.FolderProjectPlacement, space, _id, { homeFolder: parent })
      )
    ]
    const promotedIds = parent === null ? [] : links.map(({ projectId }) => referenceId(projectId, parent))
    if (parent !== null && promotedIds.length > 0) {
      const existing = await adapter.findAll(ctx, workbench.class.FolderProjectReference, {
        workspace,
        _id: { $in: promotedIds }
      })
      const existingIds = new Set(existing.map(({ _id }) => _id))
      for (const { projectId } of links) {
        const id = referenceId(projectId, parent)
        if (!existingIds.has(id)) {
          promotions.push(
            factory.createTxCreateDoc(
              workbench.class.FolderProjectReference,
              space,
              { workspace, projectId, folderId: parent },
              id
            )
          )
        }
      }
    }
    if (promotions.length > 0) await adapter.tx(ctx, ...promotions)

    // Adapter batches may partially succeed. Keep the source folder and shortcuts until their destinations exist.
    const [remainingChildren, remainingHomes, promotedLinks] = await Promise.all([
      adapter.findAll(ctx, workbench.class.ProjectFolder, { workspace, parent: folderId }, { limit: 1 }),
      adapter.findAll(ctx, workbench.class.FolderProjectPlacement, { workspace, homeFolder: folderId }, { limit: 1 }),
      promotedIds.length === 0
        ? []
        : adapter.findAll(ctx, workbench.class.FolderProjectReference, { workspace, _id: { $in: promotedIds } })
    ])
    if (remainingChildren.length !== 0 || remainingHomes.length !== 0 || promotedLinks.length !== promotedIds.length) {
      throw new Error('Project folder contents could not be moved')
    }
    if (links.length > 0) {
      await adapter.tx(
        ctx,
        ...links.map(({ _id }) => factory.createTxRemoveDoc(workbench.class.FolderProjectReference, space, _id))
      )
      const remainingLinks = await adapter.findAll(
        ctx,
        workbench.class.FolderProjectReference,
        { workspace, folderId },
        { limit: 1 }
      )
      if (remainingLinks.length !== 0) throw new Error('Project folder shortcuts could not be removed')
    }

    await adapter.tx(ctx, factory.createTxRemoveDoc(workbench.class.ProjectFolder, space, folderId))
    const [remaining] = await adapter.findAll(ctx, workbench.class.ProjectFolder, { workspace, _id: folderId })
    if (remaining !== undefined) throw new Error('Project folder could not be removed')
  }
}
