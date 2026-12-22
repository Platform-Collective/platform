// SPDX-License-Identifier: EPL-2.0

import type { AccountUuid, Space } from '@hcengineering/core'

export interface MessageCopyAudience {
  private: boolean
  members: AccountUuid[]
}

export function getMessageCopyAudience (
  space: (Pick<Space, 'private' | 'members'> & { restricted?: boolean }) | undefined
): MessageCopyAudience | undefined {
  if (
    space === undefined ||
    space.restricted === true ||
    typeof space.private !== 'boolean' ||
    !Array.isArray(space.members)
  ) {
    return undefined
  }

  return {
    private: space.private,
    members: space.private ? [...new Set(space.members)].sort((a, b) => a.localeCompare(b)) : []
  }
}

export function requiresMessageCopyConfirmation (
  source: MessageCopyAudience | undefined,
  target: MessageCopyAudience | undefined
): boolean {
  if (source === undefined || target === undefined) return true
  if (!source.private) return false
  return !target.private || target.members.some((member) => !source.members.includes(member))
}

export function messageCopyConsentKey (
  project: string,
  source: MessageCopyAudience | undefined,
  target: MessageCopyAudience | undefined
): string {
  return JSON.stringify([project, source, target])
}

export function hasMessageCopyConsent (
  required: boolean,
  key: string,
  messageConsent: string,
  replyConsent: string,
  includesReplies: boolean
): boolean {
  return !required || (messageConsent === key && (!includesReplies || replyConsent === key))
}
