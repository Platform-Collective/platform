// SPDX-License-Identifier: EPL-2.0

/** The part of the account service login capabilities that decides about public sign-up. */
export interface SignUpCapabilities {
  signUpEnabled: boolean
}

/**
 * Whether the public sign-up form may be offered.
 *
 * The front-end DisableSignUp flag hides sign-up right away. Once the account
 * service capabilities are loaded they are authoritative.
 */
export function isSignUpOffered (signUpDisabled: boolean, capabilities?: SignUpCapabilities): boolean {
  if (signUpDisabled) return false
  return capabilities?.signUpEnabled !== false
}
