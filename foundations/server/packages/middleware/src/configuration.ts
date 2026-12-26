//
// Copyright © 2022 Hardcore Engineering Inc.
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
  AccountRole,
  type Doc,
  type DateNotationFormat,
  DOMAIN_CONFIGURATION,
  type MeasureContext,
  type Tx,
  type TxApplyIf,
  type TxCUD,
  TxProcessor,
  type SessionData,
  systemAccountUuid,
  type TxCreateDoc,
  type TxUpdateDoc
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import {
  BaseMiddleware,
  type Middleware,
  type TxMiddlewareResult,
  type PipelineContext
} from '@hcengineering/server-core'

interface WorkspaceSettingDoc extends Doc {
  theme?: string | null
  dateNotation?: DateNotationFormat
}

export const configurationAccountEmail = '#configurator@hc.engineering'
/**
 * @public
 */
export class ConfigurationMiddleware extends BaseMiddleware implements Middleware {
  private readonly targetDomains = [DOMAIN_CONFIGURATION]

  private constructor (
    readonly context: PipelineContext,
    next?: Middleware
  ) {
    super(context, next)
  }

  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<ConfigurationMiddleware> {
    return new ConfigurationMiddleware(context, next)
  }

  private isProtectedWorkspaceSettingChange (tx: TxCUD<Doc>): boolean {
    if (tx.objectClass !== 'setting:class:WorkspaceSetting') return false
    if (tx._class === core.class.TxRemoveDoc) return true
    if (tx._class === core.class.TxCreateDoc) {
      const attributes = (tx as TxCreateDoc<WorkspaceSettingDoc>).attributes
      return attributes.theme !== undefined || attributes.dateNotation !== undefined
    }
    if (tx._class === core.class.TxUpdateDoc) {
      const update = tx as TxUpdateDoc<WorkspaceSettingDoc> & { operations: { $rename?: Record<string, string> } }
      return ['theme', 'dateNotation'].some(
        (field) =>
          TxProcessor.txHasUpdate(update, field) || Object.values(update.operations.$rename ?? {}).includes(field)
      )
    }
    return false
  }

  private checkWorkspaceSettingAuthorization (ctx: MeasureContext<SessionData>, tx: Tx): void {
    if (!TxProcessor.isExtendsCUD(tx._class)) return
    const txCUD = tx as TxCUD<Doc>
    if (!this.isProtectedWorkspaceSettingChange(txCUD)) return
    const account = ctx.contextData.account
    if (account.role !== AccountRole.Owner && account.uuid !== systemAccountUuid && ctx.contextData.admin !== true) {
      throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    }
  }

  tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    for (const tx of txes) {
      if (TxProcessor.isExtendsCUD(tx._class)) {
        const txCUD = tx as TxCUD<Doc>
        const domain = this.context.hierarchy.getDomain(txCUD.objectClass)
        const account = ctx.contextData.account
        if (this.targetDomains.includes(domain)) {
          if (account.role !== AccountRole.Owner && ctx.contextData.admin !== true) {
            throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
          }
        }
      }
      this.checkWorkspaceSettingAuthorization(ctx, tx)
      if (tx._class === core.class.TxApplyIf) {
        for (const child of (tx as TxApplyIf).txes) {
          this.checkWorkspaceSettingAuthorization(ctx, child)
        }
      }
    }
    return this.provideTx(ctx, txes)
  }
}
