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

export interface AccountConfiguration {
  inviteOrSsoSignup: boolean
  disableSignup: boolean
  allowProviderSignup: boolean
}

export function readAccountConfiguration (env: NodeJS.ProcessEnv = process.env): AccountConfiguration {
  const signupMode = env.ACCOUNT_SIGNUP_MODE
  if (signupMode != null && signupMode !== '' && signupMode !== 'invite_or_sso') {
    throw new Error(`Unsupported ACCOUNT_SIGNUP_MODE value: ${signupMode}`)
  }

  return {
    inviteOrSsoSignup: signupMode === 'invite_or_sso',
    disableSignup: env.DISABLE_SIGNUP === 'true',
    allowProviderSignup: env.ALLOW_PROVIDER_SIGNUP === 'true'
  }
}

/**
 * Returns operator warnings for configuration combinations that are valid but easy to misread.
 * The service still starts with these combinations.
 */
export function getAccountConfigurationWarnings (config: AccountConfiguration): string[] {
  const warnings: string[] = []
  if (config.inviteOrSsoSignup && config.disableSignup && !config.allowProviderSignup) {
    warnings.push(
      'ACCOUNT_SIGNUP_MODE=invite_or_sso is combined with DISABLE_SIGNUP=true: new accounts cannot be created through SSO providers either. Set ALLOW_PROVIDER_SIGNUP=true to allow new SSO accounts.'
    )
  }
  return warnings
}

// Account-service configuration is fixed for the lifetime of a process.
export let accountConfiguration: Readonly<AccountConfiguration> = Object.freeze(readAccountConfiguration())

/**
 * Replaces the process configuration for the duration of a test and returns a
 * restore callback. Production code must treat the configuration as immutable.
 */
export function overrideAccountConfigurationForTests (overrides: Partial<AccountConfiguration>): () => void {
  const previous = accountConfiguration
  accountConfiguration = Object.freeze({ ...accountConfiguration, ...overrides })

  return () => {
    accountConfiguration = previous
  }
}
