//
// Copyright © 2023 Hardcore Engineering Inc.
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

import { COLLABORATOR_SESSION_EXPIRED, decodeDocumentId } from '@hcengineering/collaborator-client'
import { MeasureContext } from '@hcengineering/core'
import { TokenError, decodeToken, isTokenExpired, type Token } from '@hcengineering/server-token'
import { Extension, onAuthenticatePayload } from '@hocuspocus/server'
import { isReadOnlyOrGuest } from '@hcengineering/account'

import { Context, buildContext, type SocketContext } from '../context'
import { getWorkspaceIds } from '../utils'

function getSessionDeadline (token: Token): number | undefined {
  if (token.extra?.authMethod !== 'oidc' || token.exp === undefined || !Number.isFinite(token.exp)) return undefined
  return token.exp * 1000
}

function sessionExpiredError (): Error {
  return Object.assign(new Error('Session expired'), { reason: COLLABORATOR_SESSION_EXPIRED.reason })
}

function decodeAuthenticationToken (raw: string): Token {
  try {
    return decodeToken(raw)
  } catch (err) {
    // jwt-simple reports expiry after verifying the signature. Read the verified
    // payload to distinguish a bounded login from other expired credentials.
    if (err instanceof TokenError && err.message === 'Token expired') {
      const token = decodeToken(raw, false)
      if (getSessionDeadline(token) !== undefined) throw sessionExpiredError()
    }
    throw err
  }
}

export interface AuthenticationConfiguration {
  ctx: MeasureContext
}

export class AuthenticationExtension implements Extension {
  private readonly configuration: AuthenticationConfiguration

  constructor (configuration: AuthenticationConfiguration) {
    this.configuration = configuration
  }

  async onAuthenticate (data: onAuthenticatePayload): Promise<Context> {
    const ctx = this.configuration.ctx
    const { workspaceId } = decodeDocumentId(data.documentName)

    return await ctx.with(
      'authenticate',
      {},
      async () => {
        const token = decodeAuthenticationToken(data.token)
        const readonly = isReadOnlyOrGuest(token.account, token.extra)

        ctx.info('authenticate', {
          workspaceId,
          account: token.account,
          mode: token.extra?.mode ?? '',
          readonly
        })

        if (readonly) {
          data.connection.readOnly = true
        }

        // verify workspace can be accessed with the token
        const ids = await getWorkspaceIds(data.token)

        // verify workspace uuid in the document matches the token
        if (ids.uuid !== workspaceId) {
          throw new Error('documentName must include workspace id')
        }

        const deadline = getSessionDeadline(token)
        if (deadline !== undefined) {
          if (isTokenExpired(token)) throw sessionExpiredError()
          const context = data.context as SocketContext
          context.setSessionDeadline(deadline)
        }

        return buildContext(data, ids, token)
      },
      { workspaceId }
    )
  }
}
