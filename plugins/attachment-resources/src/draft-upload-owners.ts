// SPDX-License-Identifier: EPL-2.0

export interface DraftUploadOwner {
  owner?: () => boolean
  pending: Map<AbortController, Promise<unknown>>
}

export const draftUploadOwners = new WeakMap<object, Map<string, DraftUploadOwner>>()
