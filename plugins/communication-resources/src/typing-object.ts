// SPDX-License-Identifier: EPL-2.0

export function getTypingObjectId (cardId: string, peerId?: string): string {
  return peerId ? `peer:${peerId}` : cardId
}
