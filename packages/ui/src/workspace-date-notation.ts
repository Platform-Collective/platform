// SPDX-License-Identifier: EPL-2.0
import type { DateNotationFormat } from '@hcengineering/core'
import { readonly, writable } from 'svelte/store'

const workspaceDateNotation = writable<DateNotationFormat>('regional')

/** Date format configured for the current workspace. @public */
export const workspaceDateNotationStore = readonly(workspaceDateNotation)

/** Publish the workspace setting, defaulting missing or unknown values to regional formatting. @public */
export function setWorkspaceDateNotation (notation: DateNotationFormat | null | undefined): void {
  workspaceDateNotation.set(notation === 'iso' ? 'iso' : 'regional')
}
