//
// Copyright © 2024 Hardcore Engineering Inc.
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
  type Class,
  type Doc,
  type Domain,
  type Permission,
  type Ref,
  type Role,
  type RolesAssignment,
  type Space,
  type SpaceType,
  type Tx,
  type TxApplyIf,
  type TxCUD,
  type TxMixin,
  TxProcessor,
  type TxUpdateDoc,
  type TypedSpace,
  type MeasureContext,
  type SessionData,
  type AccountUuid,
  matchQuery
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { type Middleware, type TxMiddlewareResult, type PipelineContext } from '@hcengineering/server-core'
import contact from '@hcengineering/contact'
import { BaseMiddleware } from '@hcengineering/server-core'
import { getUpdatedAttributes, isSystem } from './utils'

const SPACE_ADMIN_ATTRIBUTES = new Set([
  'owners',
  'members',
  'private',
  'restricted',
  'type',
  'autoJoin',
  'autoJoinForRoles'
])

const SPACE_IDENTITY_ATTRIBUTES = new Set(['_id', '_class', 'space', 'createdBy'])
const REFRESH_RETRY_DELAY_MS = 1000

interface ClassifiedTransaction {
  tx: TxCUD<Doc>
  administration: boolean
}

interface BatchClassification {
  transactions: ClassifiedTransaction[]
  administration: boolean
}

/**
 * @public
 */
export class SpacePermissionsMiddleware extends BaseMiddleware implements Middleware {
  private whitelistSpaces = new Set<Ref<Space>>()
  private readonly restrictedSpaces = new Set<Ref<Space>>()
  private assignmentBySpace: Record<Ref<Space>, RolesAssignment> = {}
  private permissionsBySpace: Record<Ref<Space>, Record<AccountUuid, Set<Permission>>> = {}
  private typeBySpace: Record<Ref<Space>, Ref<SpaceType>> = {}
  private administrationTail: Promise<void> = Promise.resolve()
  private pendingAdministration = 0
  private readonly pendingSpaces = new Map<Ref<Space>, Promise<void>>()
  private readonly failedSpaces = new Set<Ref<Space>>()
  private retryTimer?: NodeJS.Timeout
  private closed = false
  private serverOnlyByDomain: Map<Domain, Array<Ref<Class<Doc>>>> | undefined
  wasInit: Promise<void> | boolean = false

  private constructor (
    private readonly ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ) {
    super(context, next)
  }

  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<SpacePermissionsMiddleware> {
    return new SpacePermissionsMiddleware(ctx, context, next)
  }

  private async init (ctx: MeasureContext): Promise<void> {
    if (this.wasInit === true) {
      return
    }
    if (this.wasInit === false) {
      this.wasInit = (async () => {
        const spaces: Space[] = (await this.next?.findAll(ctx, core.class.Space, {}, { prefix: 'security' })) ?? []

        for (const space of spaces) {
          if (this.isTypedSpace(space)) {
            this.addRestrictedSpace(space)
          }
        }

        this.whitelistSpaces = new Set(spaces.filter((s) => !this.isTypedSpaceClass(s._class)).map((p) => p._id))
      })()
    }
    if (this.wasInit instanceof Promise) {
      try {
        await this.wasInit
        this.wasInit = true
      } catch (err) {
        this.wasInit = false
        throw err
      }
    }
  }

  private getPermissions (): Permission[] {
    return this.context.modelDb.findAllSync(core.class.Permission, {})
  }

  private getRoles (spaceTypeId: Ref<SpaceType>): Role[] {
    return this.context.modelDb.findAllSync(core.class.Role, { attachedTo: spaceTypeId })
  }

  private getRolePermissions (
    roles: Role[],
    assignment: RolesAssignment,
    permissions: Permission[]
  ): Record<AccountUuid, Set<Permission>> {
    const result: Record<AccountUuid, Set<Permission>> = {}
    for (const role of roles) {
      const roleMembers: AccountUuid[] = assignment[role._id] ?? []

      for (const member of roleMembers) {
        if (result[member] === undefined) {
          result[member] = new Set()
        }

        for (const permission of role.permissions) {
          const p = permissions.find((p) => p._id === permission)
          if (p === undefined) continue
          result[member].add(p)
        }
      }
    }
    return result
  }

  private addRestrictedSpace (space: TypedSpace): void {
    const spaceType = this.context.modelDb.findAllSync(core.class.SpaceType, { _id: space.type })[0]

    if (spaceType === undefined) {
      this.clearSpace(space._id)
      this.typeBySpace[space._id] = space.type
      if (space.restricted === true) this.restrictedSpaces.add(space._id)
      return
    }

    // Role grants must come from stored mixin data, without proxy fallback to top-level keys.
    const assignment: RolesAssignment = Reflect.get(space, spaceType.targetClass) ?? {}

    const allPossibleRoles = this.context.modelDb.findAllSync(core.class.Role, {})
    const requiredValues: RolesAssignment = {}
    for (const role of allPossibleRoles) {
      const v = assignment[role._id]
      if (v !== undefined) {
        requiredValues[role._id] = v
      }
    }

    const permissions = this.getRolePermissions(this.getRoles(spaceType._id), assignment, this.getPermissions())
    this.clearSpace(space._id)
    this.permissionsBySpace[space._id] = permissions
    this.assignmentBySpace[space._id] = requiredValues
    this.typeBySpace[space._id] = space.type
    if (space.restricted === true) this.restrictedSpaces.add(space._id)
  }

  private isTypedSpaceClass (_class: Ref<Class<Space>>): boolean {
    const h = this.context.hierarchy

    return h.isDerived(_class, core.class.TypedSpace)
  }

  private isTypedSpace (space: Space): space is TypedSpace {
    return this.isTypedSpaceClass(space._class)
  }

  /**
   * @private
   *
   * Checks if the required permission is present in the space for the given context
   */
  private checkPermission (
    ctx: MeasureContext<SessionData>,
    space: Ref<TypedSpace>,
    tx: TxCUD<Doc>,
    isSpace: boolean
  ): boolean {
    const account = ctx.contextData.account
    if (account.primarySocialId === core.account.System) return true
    const permissions = this.permissionsBySpace[space]?.[account.uuid] ?? []
    let withoutMatch: Permission | undefined
    for (const permission of permissions) {
      if (!isTxClassMatched(tx, permission)) continue
      if (
        permission.objectClass !== undefined &&
        !this.context.hierarchy.isDerived(getTxObjectClass(tx), permission.objectClass)
      ) {
        continue
      }
      if (permission.txMatch === undefined) {
        withoutMatch = permission
        continue
      } else {
        const checkMatch = matchQuery([tx], permission.txMatch, tx._class, this.context.hierarchy, true)
        if (checkMatch.length === 0) {
          continue
        }
      }
      return permission.forbid !== undefined ? !permission.forbid : true
    }

    if (withoutMatch !== undefined) {
      return withoutMatch.forbid !== undefined ? !withoutMatch.forbid : true
    }

    if (isSpace || !this.restrictedSpaces.has(space)) {
      return true
    }

    const attachedDocAncestors = this.context.hierarchy.getAncestors(core.class.AttachedDoc)
    const ancestors = this.context.hierarchy.getAncestors(getTxObjectClass(tx))
    const targetAncestors = ancestors.filter((a) => !attachedDocAncestors.includes(a))

    const allPermissions = this.context.modelDb.findAllSync(core.class.Permission, {
      objectClass: { $in: targetAncestors }
    })
    for (const permission of allPermissions) {
      if (!isTxClassMatched(tx, permission)) continue
      if (
        permission.objectClass !== undefined &&
        !this.context.hierarchy.isDerived(getTxObjectClass(tx), permission.objectClass)
      ) {
        continue
      }
      if (permission.txMatch === undefined) {
        return false
      } else {
        const checkMatch = matchQuery([tx], permission.txMatch, tx._class, this.context.hierarchy, true)
        if (checkMatch.length === 0) {
          continue
        }
        return false
      }
    }

    return true
  }

  private throwForbidden (): never {
    throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
  }

  // /**
  //  * @private
  //  *
  //  * Throws if the required permission is missing in the space for the given context
  //  */
  // private async needPermission (ctx: MeasureContext, space: Ref<TypedSpace>, id: Ref<Permission>): Promise<void> {
  //   if (this.checkPermission(ctx, space, id)) {
  //     return
  //   }

  //   this.throwForbidden()
  // }

  private clearSpace (spaceId: Ref<Space>): void {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.permissionsBySpace[spaceId]
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.assignmentBySpace[spaceId]
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.typeBySpace[spaceId]
    this.whitelistSpaces.delete(spaceId)
    this.restrictedSpaces.delete(spaceId)
  }

  private isSpaceTypeTx (tx: TxCUD<Doc>): boolean {
    const h = this.context.hierarchy
    const stored = this.context.modelDb.findObject(tx.objectId)
    return [tx.objectClass, stored?._class].some(
      (_class) =>
        _class !== undefined && (h.isDerived(_class, core.class.Role) || h.isDerived(_class, core.class.SpaceType))
    )
  }

  private classifyBatch (txes: Tx[]): BatchClassification {
    const classification: BatchClassification = { transactions: [], administration: false }
    const active = new Set<Tx>()
    const visit = (tx: Tx): void => {
      if (tx._class === core.class.TxApplyIf) {
        if (active.has(tx)) this.throwForbidden()
        active.add(tx)
        for (const child of (tx as TxApplyIf).txes) visit(child)
        active.delete(tx)
        return
      }
      if (!TxProcessor.isExtendsCUD(tx._class)) return
      const cud = tx as TxCUD<Doc>
      const administration = this.isAdministrationTx(cud)
      classification.transactions.push({ tx: cud, administration })
      classification.administration ||= administration
    }
    for (const tx of txes) visit(tx)
    return classification
  }

  private getPreviousTypes (transactions: ClassifiedTransaction[]): Map<Ref<Doc>, Ref<SpaceType>> {
    const types = new Map<Ref<Doc>, Ref<SpaceType>>()
    for (const { tx } of transactions) {
      const role = this.context.modelDb.findObject<Role>(tx.objectId as Ref<Role>)
      if (role !== undefined && this.context.hierarchy.isDerived(role._class, core.class.Role)) {
        types.set(tx.objectId, role.attachedTo)
      }
    }
    return types
  }

  private collectChangedSpaces (
    transactions: ClassifiedTransaction[],
    types: Map<Ref<Doc>, Ref<SpaceType>>,
    spaces = new Set<Ref<Space>>(),
    uncertain = false
  ): Set<Ref<Space>> {
    for (const { tx: cud, administration } of transactions) {
      if (this.isSpaceTypeTx(cud)) {
        const role = this.context.modelDb.findObject<Role>(cud.objectId as Ref<Role>)
        const typeIds = new Set([role?.attachedTo, types.get(cud.objectId), cud.attachedTo, cud.objectId])
        for (const [spaceId, spaceTypeId] of Object.entries(this.typeBySpace)) {
          if (!typeIds.has(spaceTypeId)) continue
          if (this.context.hierarchy.isDerived(cud.objectClass, core.class.SpaceType)) {
            spaces.add(spaceId as Ref<Space>)
          } else {
            this.permissionsBySpace[spaceId as Ref<Space>] = this.getRolePermissions(
              this.getRoles(spaceTypeId),
              this.assignmentBySpace[spaceId as Ref<Space>] ?? {},
              this.getPermissions()
            )
          }
        }
        continue
      }
      if (!this.context.hierarchy.isDerived(cud.objectClass, core.class.Space)) continue
      // A create may have failed silently or belonged to an unmatched TxApplyIf.
      // Only a stored-class read can establish that its id is safe to whitelist.
      // After a rejected write the stored outcome is unknown, so removals are re-read as well.
      if (administration || cud._class === core.class.TxCreateDoc || uncertain) {
        spaces.add(cud.objectId as Ref<Space>)
      } else if (cud._class === core.class.TxRemoveDoc) {
        this.clearSpace(cud.objectId as Ref<Space>)
      }
    }
    return spaces
  }

  private async refreshSpaces (ctx: MeasureContext, ids: Set<Ref<Space>>): Promise<void> {
    if (ids.size === 0) return
    let release: () => void = () => {}
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    for (const id of ids) this.pendingSpaces.set(id, pending)
    try {
      // Keep the last committed entries while readers wait for their replacements.
      const spaces =
        (await this.next?.findAll(ctx, core.class.Space, { _id: { $in: Array.from(ids) } }, { prefix: 'security' })) ??
        []
      const byId = new Map(spaces.map((space) => [space._id, space]))
      for (const id of ids) {
        if (this.pendingSpaces.get(id) !== pending) continue
        const space = byId.get(id)
        if (space !== undefined && this.isTypedSpace(space)) this.addRestrictedSpace(space)
        else {
          this.clearSpace(id)
          if (space !== undefined) this.whitelistSpaces.add(id)
        }
        this.failedSpaces.delete(id)
      }
      this.reportMetrics()
    } catch (err) {
      for (const id of ids) {
        if (this.pendingSpaces.get(id) === pending) this.failedSpaces.add(id)
      }
      // Persistence already succeeded. Keep the committed write successful and
      // retain the last grants until a background or request-driven refresh succeeds.
      ctx.error('Failed to refresh space permissions', { ids: Array.from(ids), err })
      this.reportMetrics()
      this.scheduleRefreshRetry()
    } finally {
      for (const id of ids) {
        if (this.pendingSpaces.get(id) === pending) this.pendingSpaces.delete(id)
      }
      release()
    }
  }

  /** Report blocked spaces and the administration queue as workspace metrics. */
  private reportMetrics (): void {
    this.ctx.measure('space-permissions-failed', this.failedSpaces.size, true)
    this.ctx.measure('space-permissions-admin-queue', this.pendingAdministration, true)
  }

  private scheduleRefreshRetry (): void {
    if (this.closed || this.retryTimer !== undefined || this.failedSpaces.size === 0) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      void this.refreshSpaces(this.ctx, new Set(this.failedSpaces))
    }, REFRESH_RETRY_DELAY_MS)
    this.retryTimer.unref()
  }

  override async close (): Promise<void> {
    this.closed = true
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer)
      this.retryTimer = undefined
    }
    await super.close()
  }

  private isSpaceAdminAttribute (attribute: string): boolean {
    if (
      SPACE_ADMIN_ATTRIBUTES.has(attribute) ||
      attribute.startsWith('_') ||
      this.context.hierarchy.isMixin(attribute as Ref<Class<Doc>>)
    ) {
      return true
    }
    const role = this.context.modelDb.findObject(attribute as Ref<Role>)
    return role !== undefined && this.context.hierarchy.isDerived(role._class, core.class.Role)
  }

  private isAdministrationTx (cudTx: TxCUD<Doc>): boolean {
    const h = this.context.hierarchy
    if (this.isSpaceTypeTx(cudTx)) return true
    if (!h.isDerived(cudTx.objectClass, core.class.Space)) return false
    if (cudTx._class === core.class.TxCreateDoc || cudTx._class === core.class.TxRemoveDoc) {
      return this.isTypedSpaceClass(cudTx.objectClass) || this.typeBySpace[cudTx.objectId as Ref<Space>] !== undefined
    }
    // A declared untyped class is only trustworthy for a known untyped id.
    // Unknown and typed ids must reach the stored-class authorization read.
    if (
      !this.isTypedSpaceClass(cudTx.objectClass) &&
      cudTx.objectClass !== core.class.Space &&
      this.whitelistSpaces.has(cudTx.objectId as Ref<Space>)
    ) {
      // Identity writes can turn an untyped space into a typed one. Refresh its
      // cache entry after persistence instead of retaining the untyped whitelist.
      if (cudTx._class === core.class.TxUpdateDoc) {
        const attributes = getUpdatedAttributes((cudTx as TxUpdateDoc<Doc>).operations)
        return (
          attributes === 'all' || Array.from(attributes).some((attribute) => SPACE_IDENTITY_ATTRIBUTES.has(attribute))
        )
      }
      if (cudTx._class === core.class.TxMixin) return '$rename' in (cudTx as TxMixin<Space, Space>).attributes
      return false
    }
    if (cudTx._class === core.class.TxMixin) {
      const mixinTx = cudTx as TxMixin<Space, Space>
      if (!h.isMixin(mixinTx.mixin)) return true
      // Only universally applicable mixins can skip a stored-class check safely.
      if (!h.isDerived(core.class.Space, h.getBaseClass(mixinTx.mixin))) return true
      const attributes = getUpdatedAttributes(mixinTx.attributes)
      return (
        attributes === 'all' ||
        '$rename' in mixinTx.attributes ||
        this.context.modelDb.findAllSync(core.class.SpaceType, { targetClass: mixinTx.mixin }).length > 0
      )
    }
    if (cudTx._class !== core.class.TxUpdateDoc) return true
    const attributes = getUpdatedAttributes((cudTx as TxUpdateDoc<Doc>).operations)
    return (
      attributes === 'all' ||
      Array.from(attributes).some(
        (attribute) =>
          this.isSpaceAdminAttribute(attribute) || SPACE_IDENTITY_ATTRIBUTES.has(attribute) || attribute === 'archived'
      )
    )
  }

  async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    await this.init(ctx)
    const classification = this.classifyBatch(txes)
    let release: (() => void) | undefined
    if (classification.administration) {
      const previous = this.administrationTail
      this.administrationTail = new Promise<void>((resolve) => {
        release = resolve
      })
      this.pendingAdministration++
      this.reportMetrics()
      await previous
    }
    // Model changes can declare new server-only classes. The hierarchy changes while the
    // transaction is processed, so concurrent checks may cache the old state meanwhile.
    const modelChange = classification.transactions.some(({ tx }) => tx.objectSpace === core.space.Model)
    if (modelChange) this.serverOnlyByDomain = undefined
    try {
      const previousTypes = this.getPreviousTypes(classification.transactions)
      await this.refreshSpaces(ctx, new Set(this.failedSpaces))
      for (const { tx } of classification.transactions) {
        await this.checkPermissions(ctx, tx)
      }
      let res: TxMiddlewareResult
      try {
        res = await this.provideTx(ctx, txes)
      } catch (err) {
        // A later pipeline step can fail after storage already committed the change.
        // Re-read the affected spaces so a stored revocation cannot keep a stale grant.
        await this.refreshAfterRejectedWrite(ctx, classification.transactions, previousTypes)
        throw err
      }
      const changedSpaces = this.collectChangedSpaces(classification.transactions, previousTypes)
      const broadcasts = this.classifyBatch(ctx.contextData.broadcast.txes)
      this.collectChangedSpaces(broadcasts.transactions, previousTypes, changedSpaces)
      await this.refreshSpaces(ctx, changedSpaces)
      return res
    } finally {
      if (modelChange) this.serverOnlyByDomain = undefined
      release?.()
      if (release !== undefined) {
        this.pendingAdministration--
        this.reportMetrics()
      }
    }
  }

  private async refreshAfterRejectedWrite (
    ctx: MeasureContext<SessionData>,
    transactions: ClassifiedTransaction[],
    previousTypes: Map<Ref<Doc>, Ref<SpaceType>>
  ): Promise<void> {
    try {
      const changedSpaces = this.collectChangedSpaces(transactions, previousTypes, undefined, true)
      const broadcasts = this.classifyBatch(ctx.contextData.broadcast.txes)
      this.collectChangedSpaces(broadcasts.transactions, previousTypes, changedSpaces, true)
      // refreshSpaces marks unreadable spaces as failed, which blocks them until a retry succeeds.
      await this.refreshSpaces(ctx, changedSpaces)
    } catch (err) {
      ctx.error('Failed to refresh space permissions after a rejected write', { err })
    }
  }

  private isServerOnlyClass (_class: Ref<Class<Doc>>): boolean {
    return this.context.hierarchy.classHierarchyMixin(_class, core.mixin.TxAccessLevel)?.serverOnly === true
  }

  /** Topmost server-only classes per domain; a read by class also covers its descendants. */
  private getServerOnlyClasses (domain: Domain): Array<Ref<Class<Doc>>> {
    if (this.serverOnlyByDomain === undefined) {
      const h = this.context.hierarchy
      const byDomain = new Map<Domain, Array<Ref<Class<Doc>>>>()
      for (const _class of h.getMixinClasses(core.mixin.TxAccessLevel)) {
        if (!this.isServerOnlyClass(_class)) continue
        const parent = h.findClass(_class)?.extends
        if (parent !== undefined && this.isServerOnlyClass(parent)) continue
        const classDomain = h.findDomain(_class)
        if (classDomain === undefined) continue
        byDomain.set(classDomain, [...(byDomain.get(classDomain) ?? []), _class])
      }
      this.serverOnlyByDomain = byDomain
    }
    return this.serverOnlyByDomain.get(domain) ?? []
  }

  /**
   * Server-only classes may be written only by the trusted server pipeline or the system account.
   * Derived transactions enter the pipeline after permission checks, so a client-supplied
   * transaction space cannot identify server-generated writes.
   */
  private async checkServerOnly (ctx: MeasureContext<SessionData>, cudTx: TxCUD<Doc>): Promise<void> {
    if (ctx.contextData.account.primarySocialId === core.account.System) return
    const h = this.context.hierarchy
    if (this.isServerOnlyClass(cudTx.objectClass)) this.throwForbidden()
    if (cudTx._class === core.class.TxMixin && this.isServerOnlyClass((cudTx as TxMixin<Doc, Doc>).mixin)) {
      this.throwForbidden()
    }
    if (cudTx._class === core.class.TxUpdateDoc) {
      // DocumentUpdate does not declare _class, but storage applies it like any other key.
      const target: Ref<Class<Doc>> | undefined = Reflect.get((cudTx as TxUpdateDoc<Doc>).operations, '_class')
      if (target !== undefined && (h.findClass(target) === undefined || this.isServerOnlyClass(target))) {
        this.throwForbidden()
      }
    }
    if (cudTx._class === core.class.TxCreateDoc) return
    // Storage addresses updates, mixins and removes by domain and id, so the declared class
    // is not authoritative: check the class the document is actually stored with.
    const domain = h.findDomain(cudTx.objectClass)
    if (domain === undefined) return
    for (const _class of this.getServerOnlyClasses(domain)) {
      const stored = await this.next?.findAll(
        ctx,
        _class,
        { _id: cudTx.objectId },
        { limit: 1, projection: { _id: 1 }, prefix: 'security' }
      )
      if (stored !== undefined && stored.length > 0) this.throwForbidden()
    }
  }

  protected async checkPermissions (ctx: MeasureContext<SessionData>, cudTx: TxCUD<Doc>): Promise<void> {
    await this.checkServerOnly(ctx, cudTx)
    const isSpace = this.context.hierarchy.isDerived(cudTx.objectClass, core.class.Space)
    const ids = [cudTx.objectSpace, ...(isSpace ? [cudTx.objectId as Ref<Space>] : [])]
    const waited = new Set<Promise<void>>()
    for (;;) {
      // Re-read every relevant entry after each await: a newer refresh can
      // replace the one we observed, including for an already visited space.
      const pending = ids.map((id) => this.pendingSpaces.get(id)).find((value) => value !== undefined)
      if (pending === undefined) break
      if (waited.has(pending)) this.throwForbidden()
      waited.add(pending)
      await pending
    }
    this.checkSpacePermissions(ctx, cudTx, cudTx.objectSpace)
    if (isSpace) {
      this.checkSpaceTypePermissions(ctx, cudTx as TxCUD<Space>)
      this.checkSpacePermissions(ctx, cudTx, cudTx.objectId as Ref<Space>, true)
    }
  }

  private checkSpaceTypePermissions (ctx: MeasureContext, cudTx: TxCUD<Space>): void {
    const account = ctx.contextData.account
    const h = this.context.hierarchy
    if (account.primarySocialId === core.account.System) return

    if (h.isDerived(cudTx.objectClass, contact.class.PersonSpace)) {
      this.throwForbidden()
    }
  }

  private checkSpacePermissions (
    ctx: MeasureContext,
    cudTx: TxCUD<Doc>,
    targetSpaceId: Ref<Space>,
    isSpace: boolean = false
  ): void {
    const account = ctx.contextData.account
    if (
      this.failedSpaces.has(targetSpaceId) &&
      account.primarySocialId !== core.account.System &&
      !isSystem(account, ctx)
    ) {
      this.throwForbidden()
    }
    if (this.whitelistSpaces.has(targetSpaceId)) {
      return
    }
    // NOTE: move this checking logic later to be defined in some server plugins?
    // so they can contribute checks into the middleware for their custom permissions?
    if (!this.checkPermission(ctx, targetSpaceId as Ref<TypedSpace>, cudTx, isSpace)) {
      this.throwForbidden()
    }
  }
}

function isMixinUpdateTx (tx: Tx): boolean {
  return tx._class === core.class.TxMixin && Object.keys((tx as TxMixin<Doc, Doc>).attributes).length > 0
}

function isTxClassMatched (tx: Tx, permission: Permission): boolean {
  if (permission.txClass === tx._class) return true
  if (permission.txMatch === undefined && isMixinUpdateTx(tx)) {
    return permission.txClass === core.class.TxUpdateDoc
  }
  return false
}

function getTxObjectClass (tx: TxCUD<Doc>): Ref<Class<Doc>> {
  return tx._class === core.class.TxMixin ? (tx as TxMixin<Doc, Doc>).mixin : tx.objectClass
}
