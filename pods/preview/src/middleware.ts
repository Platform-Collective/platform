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

import { Analytics } from '@hcengineering/analytics'
import { type AccountUuid, AccountRole, MeasureContext, systemAccountUuid } from '@hcengineering/core'
import { PlatformError } from '@hcengineering/platform'
import { extractToken, getAccountClient, readToken } from '@hcengineering/server-client'
import { Token } from '@hcengineering/server-token'
import { type Response, type Request, type NextFunction, type RequestHandler, type ErrorRequestHandler } from 'express'
import { LRUCache } from 'lru-cache'
import { HttpError } from './error'

const previewRoles = new Set([
  AccountRole.Guest,
  AccountRole.User,
  AccountRole.Maintainer,
  AccountRole.Owner,
  AccountRole.Admin
])

const networkErrorCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET'
])

const workspaceMemberships = new LRUCache<AccountUuid, Set<string>, string>({
  max: 1000,
  ttl: 30_000,
  fetchMethod: async (account, _cached, { context: credential }) => {
    const client = getAccountClient(credential)
    // Keep the membership endpoint's workspace status checks and require a role from the login endpoint.
    const [workspaces, loginInfo] = await Promise.all([client.getUserWorkspaces(), client.getLoginWithWorkspaceInfo()])
    if (loginInfo.account !== account) {
      return new Set()
    }

    const allowed = new Set<string>()
    for (const { uuid } of workspaces) {
      const role = loginInfo.workspaces[uuid]?.role
      if (role != null && previewRoles.has(role)) {
        allowed.add(uuid)
      }
    }
    return allowed
  }
})

export interface KeepAliveOptions {
  timeout: number
  max: number
}

export interface RequestWithAuth extends Request {
  token?: Token
}

export const keepAlive = (options: KeepAliveOptions): RequestHandler => {
  const { timeout, max } = options
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('Keep-Alive', `timeout=${timeout}, max=${max}`)
    next()
  }
}

export const withAdminAuthorization = (req: RequestWithAuth, res: Response, next: NextFunction): void => {
  try {
    const token = extractToken(req.headers)
    if (token == null || !(token.account === systemAccountUuid || token.extra?.admin === 'true')) {
      throw new HttpError(401, 'Unauthorized')
    }
    req.token = token

    next()
  } catch (err: any) {
    next(err)
  }
}

export const withAuthorization = (req: RequestWithAuth, res: Response, next: NextFunction): void => {
  try {
    const token = extractToken(req.headers)
    if (token == null || token.extra?.guest === 'true' || token.extra?.readonly === 'true') {
      throw new HttpError(401, 'Unauthorized')
    }
    req.token = token

    next()
  } catch (err: any) {
    next(err)
  }
}

function isAccountSession (token: Token): boolean {
  // Action tokens and scoped grants must not gain the account's workspace memberships.
  return (
    token.workspace == null &&
    token.grant == null &&
    token.sub == null &&
    token.extra?.accountSession === 'true' &&
    Object.keys(token.extra).every((key) => key === 'accountSession' || key === 'authMethod' || key === 'admin')
  )
}

/**
 * Validates blob route params and ensures the caller's token grants access to
 * the workspace taken from the URL. Must run after `withAuthorization`, which
 * guarantees a token is present.
 */
export function createBlobAuthorization (checkAccountMembership: boolean): RequestHandler {
  return (req: RequestWithAuth, res, next) => {
    void authorizeBlob(req, res, next, checkAccountMembership)
  }
}

async function authorizeBlob (
  req: RequestWithAuth,
  res: Response,
  next: NextFunction,
  checkAccountMembership: boolean
): Promise<void> {
  try {
    const workspace = req.params.workspace
    const name = req.params.name

    if (workspace === undefined || workspace === '') {
      throw new HttpError(400, 'Missing workspace')
    }
    if (name === undefined || name === '') {
      throw new HttpError(400, 'Missing blob name')
    }

    const token = req.token
    if (token == null) {
      throw new HttpError(401, 'Unauthorized')
    }

    const hasWorkspaceAccess =
      (token.workspace as string) === workspace || token.account === systemAccountUuid || token.extra?.admin === 'true'
    if (!hasWorkspaceAccess) {
      const credential = checkAccountMembership && isAccountSession(token) ? readToken(req.headers) : undefined
      if (credential === undefined) {
        throw new HttpError(401, 'Unauthorized')
      }

      const memberships = await workspaceMemberships.fetch(token.account, { context: credential }).catch((cause) => {
        throw new HttpError(503, 'Workspace membership could not be verified', { cause })
      })
      if (memberships?.has(workspace) !== true) {
        throw new HttpError(401, 'Unauthorized')
      }

      res.setHeader('Cache-Control', 'private, no-store')
    }

    next()
  } catch (err: any) {
    next(err)
  }
}

function accountFailureReason (cause: unknown): string {
  if (cause instanceof Error) {
    const networkError: unknown = cause.cause
    if (networkError instanceof Error && 'code' in networkError) {
      const code = networkError.code
      if (typeof code === 'string' && networkErrorCodes.has(code)) {
        return code
      }
    }
    const status = /^Failed to fetch: ([45]\d{2})(?: |$)/.exec(cause.message)?.[1]
    if (status !== undefined) {
      return `HTTP ${status}`
    }
    if (cause instanceof PlatformError) return 'Account service RPC error'
    if (cause instanceof SyntaxError) return 'Invalid account service response'
    if (cause instanceof TypeError) return 'Account service request failed'
  }
  return 'Account service lookup failed'
}

export interface ErrorHandlerOptions {
  ctx: MeasureContext
}

export const errorHandler = (options: ErrorHandlerOptions): ErrorRequestHandler => {
  const { ctx } = options

  return (err: any, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof HttpError) {
      // A missing blob is an expected answer, e.g. for every workspace without a logo.
      if (err.code !== 404) {
        ctx.error(err.message, {
          code: err.code,
          message: err.message,
          ...(err.cause !== undefined ? { cause: accountFailureReason(err.cause) } : {})
        })
      }
      res.status(err.code).json({ message: err.message })
      return
    }

    ctx.error(err.message, { code: err.code, message: err.message })
    Analytics.handleError(err)

    res.status(500).json({ message: err.message ?? 'Internal Server Error' })
  }
}
