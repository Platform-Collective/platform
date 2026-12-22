// SPDX-License-Identifier: EPL-2.0

import type { AccountUuid } from '@hcengineering/core'

import {
  getMessageCopyAudience,
  hasMessageCopyConsent,
  messageCopyConsentKey,
  requiresMessageCopyConfirmation
} from '../message-audience'

const alice = 'alice' as AccountUuid
const bob = 'bob' as AccountUuid
const carol = 'carol' as AccountUuid
const source = getMessageCopyAudience({ private: true, members: [bob, alice] })
const publicSpace = getMessageCopyAudience({ private: false, members: [] })

describe('message copy audience', () => {
  it('distinguishes known narrower, equal, broader and unknown project audiences', () => {
    expect(requiresMessageCopyConfirmation(source, getMessageCopyAudience({ private: true, members: [alice] }))).toBe(
      false
    )
    expect(
      requiresMessageCopyConfirmation(source, getMessageCopyAudience({ private: true, members: [alice, bob] }))
    ).toBe(false)
    expect(requiresMessageCopyConfirmation(source, getMessageCopyAudience({ private: true, members: [carol] }))).toBe(
      true
    )
    expect(requiresMessageCopyConfirmation(source, publicSpace)).toBe(true)
    expect(requiresMessageCopyConfirmation(source, undefined)).toBe(true)
    expect(requiresMessageCopyConfirmation(undefined, publicSpace)).toBe(true)
    expect(requiresMessageCopyConfirmation(publicSpace, publicSpace)).toBe(false)
    expect(getMessageCopyAudience({ private: true, members: [alice], restricted: true })).toBeUndefined()
  })

  it('requires separate consent for replies and ties both approvals to the project and its readers', () => {
    const key = messageCopyConsentKey('original-project', source, publicSpace)
    const changedProject = messageCopyConsentKey('other-project', source, publicSpace)
    const changedMembers = messageCopyConsentKey(
      'original-project',
      source,
      getMessageCopyAudience({ private: true, members: [alice, carol] })
    )

    expect(hasMessageCopyConsent(true, key, key, '', false)).toBe(true)
    expect(hasMessageCopyConsent(true, key, key, '', true)).toBe(false)
    expect(hasMessageCopyConsent(true, key, key, key, true)).toBe(true)
    expect(hasMessageCopyConsent(true, changedProject, key, key, true)).toBe(false)
    expect(hasMessageCopyConsent(true, changedMembers, key, key, true)).toBe(false)
  })
})
