//
// Copyright © 2026 Wiseless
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

// Regression tests for the OTP operator-injection bypass: RPC params such as
// `validateOtp({ email, code: { $ne: '' } })` used to reach `db.otp.findOne({ socialId, code })`
// unchanged, and the account DB layer turns `$`-prefixed keys into SQL predicates, so any
// pending OTP of the victim matched without knowing the code.

import { type AccountUuid, type MeasureContext, type PersonId, SocialIdType } from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { decodeToken, decodeTokenVerbose } from '@hcengineering/server-token'

import * as utils from '../utils'
import { type AccountDB, type SocialId } from '../types'
import {
  getLoginCapabilities,
  getMethods,
  login,
  loginOtp,
  resetGuestPersonCache,
  restorePassword,
  signUpOtp,
  validateOtp
} from '../operations'

jest.mock('@hcengineering/platform', () => {
  const actual = jest.requireActual('@hcengineering/platform')
  return {
    ...actual,
    ...actual.default,
    getMetadata: jest.fn(),
    translate: jest.fn((id, params) => `${id} << ${JSON.stringify(params)}`)
  }
})

jest.mock('@hcengineering/server-token', () => ({
  __esModule: true,
  default: jest.requireActual('@hcengineering/server-token').default,
  TokenError: jest.requireActual('@hcengineering/server-token').TokenError,
  decodeTokenVerbose: jest.fn(),
  decodeToken: jest.fn(),
  generateToken: jest.fn().mockImplementation((account) => `mocked-token-${account}`)
}))

jest.mock('@hcengineering/analytics', () => ({
  Analytics: {
    handleError: jest.fn()
  }
}))

const badRequest = new PlatformError(new Status(Severity.ERROR, platform.status.BadRequest, {}))
const forbidden = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))

const OPERATOR_PAYLOADS: any[] = [
  { $ne: '' },
  { $ne: null },
  { $gt: '' },
  { $like: '%' },
  { $in: ['000000', '111111'] },
  ['123456'],
  123456,
  true
]

describe('OTP operator injection', () => {
  const mockCtx = {
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn()
  } as unknown as MeasureContext

  const victimEmail = 'victim@example.com'
  const victimAccount = 'victim-uuid' as AccountUuid
  const attackerAccount = 'attacker-uuid' as AccountUuid
  const victimSocialId: SocialId = {
    _id: 'victim-social-id' as PersonId,
    personUuid: victimAccount,
    type: SocialIdType.EMAIL,
    value: victimEmail,
    key: `email:${victimEmail}`,
    verifiedOn: Date.now()
  }

  // A DB where every lookup succeeds, the way an operator predicate would match a real row.
  // If any of these get called with an operator, the bypass is back.
  let db: AccountDB

  const envKeys = ['DISABLE_OTP_LOGIN', 'DISABLE_SIGNUP', 'DISABLE_GUEST_LOGIN'] as const
  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    jest.restoreAllMocks()
    jest.clearAllMocks()
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
      Reflect.deleteProperty(process.env, key)
    }
    db = {
      otp: {
        find: jest
          .fn()
          .mockResolvedValue([{ socialId: victimSocialId._id, code: '424242', expiresOn: Date.now() + 60_000 }]),
        findOne: jest
          .fn()
          .mockResolvedValue({ socialId: victimSocialId._id, code: '424242', expiresOn: Date.now() + 60_000 }),
        update: jest.fn(),
        deleteMany: jest.fn()
      },
      socialId: {
        findOne: jest.fn().mockResolvedValue(victimSocialId),
        find: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        insertOne: jest.fn()
      },
      account: {
        findOne: jest.fn().mockResolvedValue({ uuid: victimAccount, hash: null, salt: null }),
        update: jest.fn()
      },
      person: {
        findOne: jest.fn().mockResolvedValue({ uuid: victimAccount, firstName: 'Vic', lastName: 'Tim' }),
        update: jest.fn(),
        insertOne: jest.fn()
      },
      invite: {
        findOne: jest.fn().mockResolvedValue({ id: 'some-invite', workspaceUuid: 'ws', expiresOn: -1 })
      },
      apiToken: {
        findOne: jest.fn()
      }
    } as unknown as AccountDB
    ;(decodeTokenVerbose as jest.Mock).mockReturnValue({ account: attackerAccount, extra: {} })
    ;(decodeToken as jest.Mock).mockReturnValue({ account: attackerAccount, extra: {} })
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) {
        Reflect.deleteProperty(process.env, key)
      } else {
        process.env[key] = savedEnv[key]
      }
    }
  })

  describe('hasQueryOperatorKeys', () => {
    test('detects operators at any depth', () => {
      expect(utils.hasQueryOperatorKeys({ code: { $ne: '' } })).toBe(true)
      expect(utils.hasQueryOperatorKeys({ $where: '1' })).toBe(true)
      expect(utils.hasQueryOperatorKeys({ a: { b: { c: [{ d: { $gt: 1 } }] } } })).toBe(true)
      expect(utils.hasQueryOperatorKeys([{ $in: [] }])).toBe(true)
    })

    test('accepts ordinary params', () => {
      expect(utils.hasQueryOperatorKeys(undefined)).toBe(false)
      expect(utils.hasQueryOperatorKeys(null)).toBe(false)
      expect(utils.hasQueryOperatorKeys('$ne')).toBe(false)
      expect(utils.hasQueryOperatorKeys({ email: 'a@b.c', code: '$123', nested: { list: ['$x'] } })).toBe(false)
      expect(utils.hasQueryOperatorKeys({ info: { 'a.b': 1, price: '$5' } })).toBe(false)
    })

    test('treats absurdly deep nesting as suspicious', () => {
      let value: any = 'x'
      for (let i = 0; i < 50; i++) value = { v: value }
      expect(utils.hasQueryOperatorKeys(value)).toBe(true)
    })
  })

  describe('wrap() guard', () => {
    test.each([
      'validateOtp',
      'loginOtp',
      'login',
      'addEmailSocialId',
      'getInviteInfo',
      'join',
      'findSocialIdBySocialKey'
    ])('%s rejects $-keys before reaching the method', async (methodName) => {
      const methods = getMethods() as Record<string, any>
      const handler = methods[methodName]
      expect(handler).toBeDefined()

      const response = await handler(
        mockCtx,
        db,
        null,
        {
          id: 7,
          method: methodName,
          params: {
            email: victimEmail,
            code: { $ne: '' },
            inviteId: { $ne: '' },
            socialKey: { $ne: '' }
          }
        },
        'some-token'
      )

      expect(response).toEqual({ id: 7, error: new Status(Severity.ERROR, platform.status.BadRequest, {}) })
      expect(db.otp.findOne).not.toHaveBeenCalled()
      expect(db.socialId.findOne).not.toHaveBeenCalled()
      expect(db.invite.findOne).not.toHaveBeenCalled()
    })

    test('rejects operators hidden deep inside params', async () => {
      const handler = (getMethods() as Record<string, any>).validateOtp
      const response = await handler(mockCtx, db, null, {
        id: 1,
        method: 'validateOtp',
        params: { email: victimEmail, code: '1', extra: { a: [{ b: { $gt: '' } }] } }
      })
      expect(response.error).toEqual(new Status(Severity.ERROR, platform.status.BadRequest, {}))
      expect(db.otp.findOne).not.toHaveBeenCalled()
    })

    test('lets ordinary requests through', async () => {
      jest.spyOn(utils, 'verifyOtpAttempt').mockResolvedValue('invalid')
      const handler = (getMethods() as Record<string, any>).validateOtp
      const response = await handler(mockCtx, db, null, {
        id: 2,
        method: 'validateOtp',
        params: { email: victimEmail, code: '000000' }
      })
      expect(response.error).toEqual(new Status(Severity.ERROR, platform.status.InvalidOtp, {}))
      expect(utils.verifyOtpAttempt).toHaveBeenCalledWith(db, victimSocialId._id, '000000')
    })
  })

  describe('validateOtp type checks (method called directly, without wrap)', () => {
    test.each(OPERATOR_PAYLOADS)('login: rejects code %p', async (code) => {
      await expect(validateOtp(mockCtx, db, null, '', { email: victimEmail, code })).rejects.toThrow(badRequest)
      expect(db.otp.find).not.toHaveBeenCalled()
      expect(db.otp.findOne).not.toHaveBeenCalled()
      expect(db.socialId.update).not.toHaveBeenCalled()
    })

    test.each(OPERATOR_PAYLOADS)('verify: rejects code %p', async (code) => {
      await expect(
        validateOtp(mockCtx, db, null, 'attacker-token', { email: victimEmail, code, action: 'verify' })
      ).rejects.toThrow(badRequest)
      expect(db.otp.find).not.toHaveBeenCalled()
      expect(db.otp.findOne).not.toHaveBeenCalled()
      expect(db.socialId.update).not.toHaveBeenCalled()
    })

    test.each([{ $ne: '' }, ['victim@example.com'], 1])('rejects email %p', async (email) => {
      await expect(validateOtp(mockCtx, db, null, '', { email, code: '123456' } as any)).rejects.toThrow(badRequest)
      expect(db.socialId.findOne).not.toHaveBeenCalled()
    })

    test('rejects non-string password and unknown action', async () => {
      await expect(
        validateOtp(mockCtx, db, null, '', { email: victimEmail, code: '1', password: { $ne: '' } } as any)
      ).rejects.toThrow(badRequest)
      await expect(
        validateOtp(mockCtx, db, null, '', { email: victimEmail, code: '1', action: { $ne: 'verify' } } as any)
      ).rejects.toThrow(badRequest)
      expect(db.otp.findOne).not.toHaveBeenCalled()
    })

    test('a correct string code still logs in', async () => {
      const result = await validateOtp(mockCtx, db, null, '', { email: victimEmail, code: '424242' })
      expect(db.otp.find).toHaveBeenCalledWith(
        { socialId: { $eq: victimSocialId._id }, expiresOn: { $gt: expect.any(Number) } },
        { createdOn: 'descending' },
        1
      )
      expect(db.otp.findOne).toHaveBeenCalledWith({
        socialId: { $eq: victimSocialId._id },
        code: { $eq: '424242' }
      })
      expect(result.token).toBeDefined()
    })
  })

  describe('verifyOtpAttempt / getEmailSocialId / getWorkspaceInvite', () => {
    test.each(OPERATOR_PAYLOADS)('verifyOtpAttempt refuses %p without a DB query', async (code) => {
      await expect(utils.verifyOtpAttempt(db, victimSocialId._id, code)).resolves.toBe('invalid')
      expect(db.otp.find).not.toHaveBeenCalled()
      expect(db.otp.update).not.toHaveBeenCalled()
      expect(db.otp.findOne).not.toHaveBeenCalled()
    })

    test('verifyOtpAttempt refuses a non-string social id and an empty code', async () => {
      await expect(utils.verifyOtpAttempt(db, { $ne: '' } as any, '123456')).resolves.toBe('invalid')
      await expect(utils.verifyOtpAttempt(db, victimSocialId._id, '')).resolves.toBe('invalid')
      expect(db.otp.find).not.toHaveBeenCalled()
      expect(db.otp.update).not.toHaveBeenCalled()
      expect(db.otp.findOne).not.toHaveBeenCalled()
    })

    test('getEmailSocialId refuses non-strings', async () => {
      await expect(utils.getEmailSocialId(db, { $ne: '' } as any)).resolves.toBeNull()
      expect(db.socialId.findOne).not.toHaveBeenCalled()
    })

    test('getWorkspaceInvite refuses non-strings', async () => {
      await expect(utils.getWorkspaceInvite(db, { $ne: '' } as any)).resolves.toBeNull()
      expect(db.invite.findOne).not.toHaveBeenCalled()
    })
  })

  describe('other entry points', () => {
    test('login rejects non-string email/password', async () => {
      await expect(login(mockCtx, db, null, '', { email: { $ne: '' }, password: 'x' } as any)).rejects.toThrow(
        badRequest
      )
      await expect(login(mockCtx, db, null, '', { email: victimEmail, password: { $ne: '' } } as any)).rejects.toThrow(
        badRequest
      )
      expect(db.socialId.findOne).not.toHaveBeenCalled()
    })

    test('loginOtp and signUpOtp reject non-string email', async () => {
      await expect(loginOtp(mockCtx, db, null, '', { email: { $ne: '' } } as any)).rejects.toThrow(badRequest)
      await expect(signUpOtp(mockCtx, db, null, '', { email: { $ne: '' }, firstName: 'A' } as any)).rejects.toThrow(
        badRequest
      )
      expect(db.socialId.findOne).not.toHaveBeenCalled()
    })
  })

  describe('DISABLE_OTP_LOGIN', () => {
    beforeEach(() => {
      process.env.DISABLE_OTP_LOGIN = 'true'
    })

    test('loginOtp is forbidden and sends nothing', async () => {
      const sendOtp = jest.spyOn(utils, 'sendOtp')
      await expect(loginOtp(mockCtx, db, null, '', { email: victimEmail })).rejects.toThrow(forbidden)
      expect(sendOtp).not.toHaveBeenCalled()
      expect(db.socialId.findOne).not.toHaveBeenCalled()
    })

    test('signUpOtp is forbidden', async () => {
      const sendOtp = jest.spyOn(utils, 'sendOtp')
      await expect(signUpOtp(mockCtx, db, null, '', { email: 'new@example.com', firstName: 'New' })).rejects.toThrow(
        forbidden
      )
      expect(sendOtp).not.toHaveBeenCalled()
    })

    test('validateOtp for login is forbidden even with the right code', async () => {
      await expect(validateOtp(mockCtx, db, null, '', { email: victimEmail, code: '424242' })).rejects.toThrow(
        forbidden
      )
      expect(db.otp.findOne).not.toHaveBeenCalled()
    })

    test('validateOtp with action "verify" (adding an email to a logged in account) still works', async () => {
      jest.spyOn(utils, 'verifyOtpAttempt').mockResolvedValue('invalid')
      await expect(
        validateOtp(mockCtx, db, null, 'token', { email: victimEmail, code: '000000', action: 'verify' })
      ).rejects.toThrow(new PlatformError(new Status(Severity.ERROR, platform.status.InvalidOtp, {})))
    })

    test('getLoginCapabilities reports otpLoginEnabled=false', async () => {
      resetGuestPersonCache()
      process.env.DISABLE_GUEST_LOGIN = 'true'
      await expect(getLoginCapabilities(mockCtx, db, null, '')).resolves.toEqual({
        signUpEnabled: true,
        guestLoginAvailable: false,
        otpLoginEnabled: false,
        workspaceCreationAllowed: expect.any(Boolean),
        publicJoinSignUpEnabled: true,
        guestSettingsLocked: false
      })
    })

    test('getLoginCapabilities reports otpLoginEnabled=true when the flag is unset', async () => {
      resetGuestPersonCache()
      Reflect.deleteProperty(process.env, 'DISABLE_OTP_LOGIN')
      process.env.DISABLE_GUEST_LOGIN = 'true'
      await expect(getLoginCapabilities(mockCtx, db, null, '')).resolves.toMatchObject({ otpLoginEnabled: true })
    })

    test('isOtpLoginDisabled only accepts the literal "true"', () => {
      expect(utils.isOtpLoginDisabled({ DISABLE_OTP_LOGIN: 'true' })).toBe(true)
      expect(utils.isOtpLoginDisabled({ DISABLE_OTP_LOGIN: 'false' })).toBe(false)
      expect(utils.isOtpLoginDisabled({})).toBe(false)
    })
  })

  describe('restorePassword', () => {
    test('lifts the password-login lock, so a locked account does not need OTP to recover', async () => {
      const lockedAccount = { uuid: victimAccount, hash: 'h', salt: 's', failedLoginAttempts: 99 }
      ;(decodeTokenVerbose as jest.Mock).mockReturnValue({
        account: victimAccount,
        extra: { restoreEmail: victimEmail }
      })
      jest.spyOn(utils, 'setPassword').mockResolvedValue()
      jest.spyOn(utils, 'verifyPassword').mockReturnValue(true)
      const reset = jest.spyOn(utils, 'resetFailedLoginAttempts').mockImplementation(async () => {
        lockedAccount.failedLoginAttempts = 0
      })
      ;(db.account.findOne as jest.Mock).mockImplementation(async () => ({ ...lockedAccount }))

      const result = await restorePassword(mockCtx, db, null, 'restore-token', { password: 'N3w-password!' })

      expect(reset).toHaveBeenCalledWith(db, victimAccount)
      expect(result.token).toBeDefined()
    })

    test('rejects a non-string password', async () => {
      await expect(restorePassword(mockCtx, db, null, 't', { password: { $ne: '' } } as any)).rejects.toThrow(
        badRequest
      )
    })
  })
})
