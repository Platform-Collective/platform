// SPDX-License-Identifier: EPL-2.0

export interface DraftUploadOwner {
  owner?: () => boolean
  pending: number
}

export const draftUploadOwners = new WeakMap<object, Map<string, DraftUploadOwner>>()
