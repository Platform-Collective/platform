//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import { getMetadata } from '@hcengineering/platform'
import { type AnySvelteComponent } from '@hcengineering/ui'
import { writable, derived, type Readable } from 'svelte/store'
import BrandingLogo from './components/icons/BrandingLogo.svelte'
import login from './plugin'

/**
 * Names of supported login themes.
 */
export type LoginThemeName = 'default'

/**
 * Theme description for login UI.
 */
export interface LoginTheme {
  name: LoginThemeName
  alignment: 'left' | 'center' | 'right'
  showLoginTitle: boolean
  backgroundComponent?: AnySvelteComponent
  // Logo above the login card; set only when the host configures `loginLogo` in branding.json
  logoComponent?: AnySvelteComponent
}

/**
 * Built-in themes for login-resources.
 * The default theme is neutral: no platform logo and the regular theme colours.
 */
export const themes: Record<LoginThemeName, LoginTheme> = {
  default: {
    name: 'default',
    alignment: 'center',
    backgroundComponent: undefined,
    logoComponent: undefined,
    showLoginTitle: false
  }
}

/**
 * Default theme name used on startup.
 */
export const DEFAULT_THEME_NAME: LoginThemeName = 'default'

/**
 * Writable store that holds current theme name.
 */
export const loginThemeName = writable<LoginThemeName>(DEFAULT_THEME_NAME)

/**
 * Readable store that resolves to the active theme object.
 * A logo configured for the host (branding.json `loginLogo`) is shown above the login card.
 */
export const loginTheme: Readable<LoginTheme> = derived(loginThemeName, ($name) => {
  const theme = themes[$name]
  return hasBrandingLogo() ? { ...theme, logoComponent: BrandingLogo } : theme
})

function hasBrandingLogo (): boolean {
  const logo = getMetadata(login.metadata.LoginLogo)
  return typeof logo?.light === 'string' && logo.light !== ''
}

/**
 * Set the current login theme by name. Throws on unknown theme name.
 */
export function setLoginTheme (name: LoginThemeName): void {
  if (!Object.prototype.hasOwnProperty.call(themes, name)) {
    throw new Error(`Unknown login theme: ${String(name)}`)
  }
  loginThemeName.set(name)
}
