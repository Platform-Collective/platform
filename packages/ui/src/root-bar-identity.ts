// SPDX-License-Identifier: EPL-2.0
import { writable } from 'svelte/store'

/** A confirmed connection owns extensions and their persisted workspace state. */
export interface RootBarIdentity {
  client: object
  workspace: string
  account: string
}

export const rootBarIdentity = writable<RootBarIdentity | undefined>(undefined)
