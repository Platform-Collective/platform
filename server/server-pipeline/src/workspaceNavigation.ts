// SPDX-License-Identifier: EPL-2.0

import {
  AccountRole,
  hasAccountRole,
  systemAccountUuid,
  TxProcessor,
  type Doc,
  type MeasureContext,
  type SessionData,
  type Tx,
  type TxCUD
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import { DOMAIN_WORKSPACE_NAVIGATION } from '@hcengineering/workbench'

/** Enforces owner access to workspace navigation defaults after ApplyTx unwraps batched writes. */
export class WorkspaceNavigationMiddleware extends BaseMiddleware {
  static async create (ctx: MeasureContext, context: PipelineContext, next?: Middleware): Promise<Middleware> {
    return new WorkspaceNavigationMiddleware(context, next)
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    const { account, admin } = ctx.contextData
    if (account.uuid !== systemAccountUuid && admin !== true && !hasAccountRole(account, AccountRole.Owner)) {
      for (const tx of txes) {
        if (
          TxProcessor.isExtendsCUD(tx._class) &&
          this.context.hierarchy.findDomain((tx as TxCUD<Doc>).objectClass) === DOMAIN_WORKSPACE_NAVIGATION
        ) {
          throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
        }
      }
    }
    return await this.provideTx(ctx, txes)
  }
}
