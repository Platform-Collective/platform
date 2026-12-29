// SPDX-License-Identifier: EPL-2.0

import { isSignUpOffered } from '../signUpAvailability'

describe('isSignUpOffered', () => {
  test('offers sign-up while capabilities are not loaded yet', () => {
    expect(isSignUpOffered(false)).toBe(true)
  })

  test('the front-end flag hides sign-up regardless of capabilities', () => {
    expect(isSignUpOffered(true)).toBe(false)
    expect(isSignUpOffered(true, { signUpEnabled: true })).toBe(false)
  })

  test('offers sign-up when the account service allows it', () => {
    expect(isSignUpOffered(false, { signUpEnabled: true })).toBe(true)
  })

  test('hides sign-up when the account service reports it as disabled (e.g. invite-or-SSO mode)', () => {
    expect(isSignUpOffered(false, { signUpEnabled: false })).toBe(false)
  })
})
