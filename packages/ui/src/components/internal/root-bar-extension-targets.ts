// SPDX-License-Identifier: EPL-2.0
import { writable } from 'svelte/store'
import type { AnyComponent, AnySvelteComponent } from '../../types'

export interface RootBarExtensionTarget {
  element: HTMLElement
  exclude: Array<AnyComponent | AnySvelteComponent>
}

export const rootBarExtensionTargets = writable<Partial<Record<'left' | 'right', RootBarExtensionTarget>>>({})
