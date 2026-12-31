// SPDX-License-Identifier: EPL-2.0

import { writable } from 'svelte/store'

export class ThemeOptions {
  constructor (
    readonly fontSize: number,
    readonly dark: boolean,
    readonly language: string,
    readonly emoji: string
  ) {}
}

export const themeStore = writable(new ThemeOptions(16, false, 'en', 'emoji'))
