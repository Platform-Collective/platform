// SPDX-License-Identifier: EPL-2.0

/** Upper bound for the cookie deletion wait when the session is bounded or already rejected. */
export const BOUNDED_LOGOUT_COOKIE_TIMEOUT_MS = 1000

export interface LogoutTokenPayload {
  exp?: unknown
  extra?: { authMethod?: unknown }
}

export interface LogoutOptions {
  /**
   * The server has just rejected the current credentials (for example a refused
   * workspace selection or an unauthorized transactor connection).
   */
  sessionRejected?: boolean
}

/**
 * Chooses how long logout waits for DELETE /cookie before it clears local state.
 *
 * A bounded OIDC session (marked token with a deadline) waits at most one second at
 * every logout entry point. When the server rejected the credentials and the client
 * holds no token at all (startup with only the account cookie), the session kind is
 * unknown, so the wait is bounded as well; a cookie that outlives a slow deletion is
 * still verified by the server on its next use.
 * Any other logout keeps waiting for the deletion, so a valid cookie cannot survive it.
 */
export function getLogoutCookieTimeout (
  payload: LogoutTokenPayload | undefined,
  options: LogoutOptions = {}
): number | undefined {
  if (payload === undefined) {
    return options.sessionRejected === true ? BOUNDED_LOGOUT_COOKIE_TIMEOUT_MS : undefined
  }
  const bounded = payload.extra?.authMethod === 'oidc' && typeof payload.exp === 'number'
  return bounded ? BOUNDED_LOGOUT_COOKIE_TIMEOUT_MS : undefined
}

/** Waits for best-effort cookie deletion, optionally bounded for expired sessions. */
export async function deleteCookieForLogout (deleteCookie: () => Promise<void>, timeoutMs?: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deletion = deleteCookie()
    if (timeoutMs === undefined) {
      await deletion
    } else {
      await Promise.race([
        deletion,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        })
      ])
    }
  } catch {
    // An unavailable account service must not prevent local logout.
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
