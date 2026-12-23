// SPDX-License-Identifier: EPL-2.0

import { AccountRole, type AccountUuid, type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import serverToken, { decodeToken, generateToken, TokenError } from '@hcengineering/server-token'
import { createAuthCookie } from '../auth-cookie'

const account = '11111111-1111-4111-8111-111111111111' as AccountUuid
const workspace = '22222222-2222-4222-8222-222222222222' as WorkspaceUuid
const ctx = { warn: jest.fn() } as unknown as MeasureContext

beforeEach(() => {
  setMetadata(serverToken.metadata.Secret, 'test-secret')
  jest.useFakeTimers()
  jest.setSystemTime(1700000000123)
})
afterEach(() => {
  jest.useRealTimers()
})

test('cookie drops only the workspace and keeps grant, sub, nbf, exp and extras', () => {
  const exp = 1700000120
  const nbf = 1700000000
  const grant = { workspace, role: AccountRole.Guest }
  const source = generateToken(account, workspace, { authMethod: 'oidc', admin: 'true' }, undefined, {
    exp,
    nbf,
    sub: account,
    grant
  })
  const cookie = createAuthCookie(ctx, source)
  expect(cookie.maxAge).toBe(119877)
  expect(decodeToken(cookie.token)).toEqual({
    account,
    exp,
    nbf,
    sub: account,
    grant,
    extra: { authMethod: 'oidc', admin: 'true' }
  })
  expect(cookie.token).toBe(
    generateToken(account, undefined, { authMethod: 'oidc', admin: 'true' }, undefined, {
      grant,
      sub: account,
      nbf,
      exp
    })
  )
})

test('delegated grant cookie without sub keeps its deadline and grant', () => {
  const exp = 1700003600
  const nbf = 1700000000
  const grant = { workspace, role: AccountRole.User, grantedBy: account }
  const cookie = createAuthCookie(ctx, generateToken(account, workspace, {}, undefined, { grant, nbf, exp }))
  expect(cookie.maxAge).toBe(3599877)
  expect(decodeToken(cookie.token)).toEqual({ account, grant, nbf, exp, extra: {} })
})

test('legacy cookie is byte-identical with the same one-year lifetime', () => {
  const cookie = createAuthCookie(ctx, generateToken(account, workspace, {}))
  expect(cookie.token).toBe(generateToken(account, undefined, {}))
  expect(cookie.maxAge).toBe(31536000000)
})

test('long finite tokens never extend the cookie beyond one year', () => {
  const cookie = createAuthCookie(ctx, generateToken(account, undefined, {}, undefined, { exp: 1800000000 }))
  expect(cookie.maxAge).toBe(31536000000)
})

test.each([1700000000, 1699999999])('expired tokens, including exact expiry, are rejected for HTTP 401: %s', (exp) => {
  jest.setSystemTime(1700000000000)
  expect(() => createAuthCookie(ctx, generateToken(account, undefined, {}, undefined, { exp }))).toThrow(TokenError)
})
