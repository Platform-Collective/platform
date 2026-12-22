// SPDX-License-Identifier: EPL-2.0

import { type MeasureContext } from '@hcengineering/core'
import { decodeTokenVerbose, generateToken, TokenError } from '@hcengineering/server-token'

const COOKIE_LIFETIME_MS = 1000 * 60 * 60 * 24 * 365

/**
 * Strips the workspace scope without changing the authentication or delegation claims
 * (grant, sub, nbf, exp), and caps the cookie lifetime at the session deadline.
 */
export function createAuthCookie (ctx: MeasureContext, token: string): { token: string, maxAge: number } {
  const { account, extra, grant, sub, nbf, exp } = decodeTokenVerbose(ctx, token)
  const maxAge = Math.min(COOKIE_LIFETIME_MS, (exp ?? Infinity) * 1000 - Date.now())
  if (maxAge <= 0) throw new TokenError('Token expired')
  return { token: generateToken(account, undefined, extra, undefined, { grant, sub, nbf, exp }), maxAge }
}
