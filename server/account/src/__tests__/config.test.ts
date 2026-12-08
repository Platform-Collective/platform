//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//

import {
  accountConfiguration,
  getAccountConfigurationWarnings,
  overrideAccountConfigurationForTests,
  readAccountConfiguration
} from '../config'

describe('account configuration', () => {
  test('keeps registration enabled by default', () => {
    expect(readAccountConfiguration({})).toEqual({
      inviteOrSsoSignup: false,
      disableSignup: false,
      allowProviderSignup: false
    })
  })

  test('reads invite-or-SSO restrictions', () => {
    expect(
      readAccountConfiguration({
        ACCOUNT_SIGNUP_MODE: 'invite_or_sso'
      })
    ).toEqual({
      inviteOrSsoSignup: true,
      disableSignup: false,
      allowProviderSignup: false
    })
  })

  test('keeps registration enabled for an empty signup mode', () => {
    expect(readAccountConfiguration({ ACCOUNT_SIGNUP_MODE: '' })).toEqual({
      inviteOrSsoSignup: false,
      disableSignup: false,
      allowProviderSignup: false
    })
  })

  test('reads signup disable and provider override settings', () => {
    expect(
      readAccountConfiguration({
        DISABLE_SIGNUP: 'true',
        ALLOW_PROVIDER_SIGNUP: 'true'
      })
    ).toEqual({
      inviteOrSsoSignup: false,
      disableSignup: true,
      allowProviderSignup: true
    })
  })

  test.each(['invite-or-sso', 'INVITE_OR_SSO'])('rejects unsupported signup mode %s', (signupMode) => {
    expect(() => readAccountConfiguration({ ACCOUNT_SIGNUP_MODE: signupMode })).toThrow(
      `Unsupported ACCOUNT_SIGNUP_MODE value: ${signupMode}`
    )
  })

  test('warns when invite-or-SSO mode also blocks new SSO accounts through DISABLE_SIGNUP', () => {
    const warnings = getAccountConfigurationWarnings(
      readAccountConfiguration({ ACCOUNT_SIGNUP_MODE: 'invite_or_sso', DISABLE_SIGNUP: 'true' })
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('ALLOW_PROVIDER_SIGNUP=true')
  })

  test.each([
    {},
    { ACCOUNT_SIGNUP_MODE: 'invite_or_sso' },
    { ACCOUNT_SIGNUP_MODE: 'invite_or_sso', DISABLE_SIGNUP: 'true', ALLOW_PROVIDER_SIGNUP: 'true' },
    { DISABLE_SIGNUP: 'true' }
  ])('does not warn for %p', (env) => {
    expect(getAccountConfigurationWarnings(readAccountConfiguration(env))).toEqual([])
  })

  test('uses frozen configuration snapshots and restores test overrides', () => {
    const original = accountConfiguration
    expect(Object.isFrozen(original)).toBe(true)

    const restoreConfiguration = overrideAccountConfigurationForTests({
      inviteOrSsoSignup: !original.inviteOrSsoSignup
    })
    try {
      expect(Object.isFrozen(accountConfiguration)).toBe(true)
      expect(accountConfiguration.inviteOrSsoSignup).toBe(!original.inviteOrSsoSignup)
    } finally {
      restoreConfiguration()
    }

    expect(accountConfiguration).toBe(original)
  })
})
