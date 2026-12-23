/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- UI TypeScript excludes Node globals by default.
/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type * as Platform from '@hcengineering/platform'
import type * as Theme from '@hcengineering/theme'

interface MountedComponent {
  $destroy: () => void
}
type ComponentConstructor = new (options: { target: HTMLElement }) => MountedComponent
interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
}

jest.mock('@hcengineering/analytics', () => ({ Analytics: { setTag: jest.fn() } }))
jest.mock('@hcengineering/platform-rig/profiles/ui/svelte', () => ({}), { virtual: true })
jest.mock('@hcengineering/theme/src/Theme.svelte', () => ({}))
jest.mock('@hcengineering/theme/src/InvertedTheme.svelte', () => ({}))

const root = resolve(__dirname, '../../../..')

function readStrings (path: string, language: string): Record<string, any> {
  return JSON.parse(readFileSync(resolve(root, path, `${language}.json`), 'utf8'))
}

function readable<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

// Every page load compiles the components again.
jest.setTimeout(30000)

describe('language selection on the login page', () => {
  let component: MountedComponent | undefined
  let theme: typeof Theme

  /** Loads the page from scratch: only localStorage survives, as after a browser reload. */
  async function openLoginPage (languages?: string[], germanStrings?: Promise<void>): Promise<void> {
    component?.$destroy()
    document.body.innerHTML = ''
    jest.resetModules()

    const platform: typeof Platform = require('@hcengineering/platform')
    theme = require('@hcengineering/theme')
    const login = require('@hcengineering/login')
    const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
      componentRuntime: () => ComponentRuntime
    }
    const loadStrings = async (path: string, language: string): Promise<Record<string, any>> => {
      if (language === 'de') await germanStrings
      return readStrings(path, language)
    }
    platform.addStringsLoader(
      login.loginId,
      async (language) => await loadStrings('plugins/login-assets/lang', language)
    )
    platform.addStringsLoader(
      'ui' as Platform.Plugin,
      async (language) => await loadStrings('packages/ui/lang', language)
    )
    theme.setDefaultLanguage('en', languages)
    if (languages !== undefined) {
      platform.setMetadata('ui:metadata:Languages' as Platform.Metadata<string[]>, languages)
    }
    await theme.initializeLanguage()
    theme.initThemeStore()

    const runtime = componentRuntime()
    const components = resolve(root, 'packages/ui/src/components')
    const empty = runtime.evaluate('', 'empty.svelte').default
    const slot = runtime.evaluate('<div><slot /></div>', 'slot.svelte').default
    runtime.modules.set('@hcengineering/platform', platform)
    runtime.modules.set('@hcengineering/theme', theme)
    runtime.modules.set('@hcengineering/login', login)
    runtime.modules.set('@hcengineering/presentation', { default: { metadata: { MailUrl: 'mail', Token: 'token' } } })
    runtime.modules.set('@hcengineering/ui', {
      Label: runtime.load(resolve(components, 'Label.svelte')).default,
      Popup: empty,
      Scroller: slot,
      fetchMetadataLocalStorage: () => null,
      location: readable({ path: ['login', 'login'] }),
      // Resolved on use only, so the page still renders where it has no selector.
      get LanguageSelector () {
        return runtime.load(resolve(components, 'LanguageSelector.svelte')).default
      }
    })
    const pages = resolve(__dirname, '../components')
    runtime.modules.set(resolve(pages, '..'), { getAccount: async () => null, pages: [] })
    runtime.modules.set(resolve(pages, '../plugin'), { default: login.default })
    runtime.modules.set(resolve(pages, '../footerActions'), { loginFooterActions: readable([]) })
    runtime.modules.set(resolve(pages, '../utils'), {
      fetchLoginCapabilities: async () => ({ otpLoginEnabled: false })
    })
    const app = readFileSync(resolve(pages, 'LoginApp.svelte'), 'utf8')
    for (const [, name] of app.matchAll(/from '\.\/(\w+)\.svelte'/g)) {
      runtime.modules.set(resolve(pages, `${name}.svelte`), { default: empty })
    }
    runtime.modules.set(
      resolve(pages, 'LoginForm.svelte'),
      runtime.evaluate(
        `<script>
          import { Label } from '@hcengineering/ui'
          import login from '../plugin'
        </script>
        <button id="log-in"><Label label={login.string.LogIn} /></button>`,
        resolve(pages, 'form.svelte')
      )
    )
    runtime.modules.set('login-app', runtime.load(resolve(pages, 'LoginApp.svelte')))
    const Page = runtime.evaluate(
      `<script>
        import { setContext } from 'svelte'
        import LoginApp from 'login-app'
        import { currentLanguageStore, languagePreferenceStore, selectLanguagePreference } from '@hcengineering/theme'
        setContext('lang', {
          currentLanguage: currentLanguageStore,
          languagePreference: languagePreferenceStore,
          setLanguage: selectLanguagePreference
        })
      </script>
      <LoginApp page="login" />`,
      'page.svelte'
    ).default as ComponentConstructor
    component = new Page({ target: document.body })
    await settle()
  }

  async function settle (): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }

  function selector (): HTMLSelectElement | null {
    return document.querySelector<HTMLSelectElement>('[data-id="language-selector"]')
  }

  async function choose (language: string): Promise<void> {
    const select = selector()
    if (select === null) throw new Error('No language selector')
    select.value = language
    select.dispatchEvent(new Event('change'))
    await settle()
  }

  const loginText = (): string | undefined => document.querySelector('#log-in')?.textContent?.trim()

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false }) })
    Object.defineProperty(window.navigator, 'languages', { configurable: true, value: ['en-US'] })
  })

  afterEach(() => {
    component?.$destroy()
    component = undefined
  })

  it('offers the browser language and exactly the supported languages', async () => {
    await openLoginPage()
    expect(loginText()).toBe('Log In')
    expect(selector()).not.toBeNull()
    expect(selector()?.value).toBe('automatic')
    expect(selector()?.getAttribute('aria-label')).toBe('Language')
    const offered = Array.from(selector()?.options ?? []).map((option) => option.value)
    expect(offered[0]).toBe('automatic')
    expect(offered.slice(1).sort()).toEqual([...theme.DEFAULT_LANGUAGES].sort())
    expect(selector()?.selectedOptions[0].textContent?.trim()).toBe('Browser language (automatic)')
  })

  it('offers only the languages configured for the deployment', async () => {
    await openLoginPage(['de', 'en'])
    expect(Array.from(selector()?.options ?? []).map((option) => option.value)).toEqual(['automatic', 'en', 'de'])
  })

  it('changes the page at once and keeps the choice after a reload', async () => {
    await openLoginPage()
    expect(selector()).not.toBeNull()
    await choose('de')
    expect(loginText()).toBe('Anmelden')
    expect(selector()?.getAttribute('aria-label')).toBe('Sprache')
    expect(document.documentElement.lang).toBe('de')

    await openLoginPage()
    expect(loginText()).toBe('Anmelden')
    expect(selector()?.value).toBe('de')
  })

  it('returns to the browser language and keeps that after a reload', async () => {
    localStorage.setItem('lang', 'de')
    await openLoginPage()
    expect(loginText()).toBe('Anmelden')
    expect(selector()?.value).toBe('de')
    await choose('automatic')
    expect(loginText()).toBe('Log In')
    await openLoginPage()
    expect(loginText()).toBe('Log In')
    expect(selector()?.value).toBe('automatic')
  })

  it('ignores a delayed translation after returning to the browser language', async () => {
    let releaseGerman!: () => void
    const germanStrings = new Promise<void>((resolve) => {
      releaseGerman = resolve
    })
    await openLoginPage(undefined, germanStrings)
    await choose('de')
    await choose('automatic')
    expect(selector()?.getAttribute('aria-label')).toBe('Language')

    releaseGerman()
    await settle()
    expect(loginText()).toBe('Log In')
    expect(selector()?.getAttribute('aria-label')).toBe('Language')
  })

  it.each(['', 'xx', '{broken'])('treats the stored language %j as no choice', async (stored) => {
    localStorage.setItem('lang', stored)
    await openLoginPage()
    expect(loginText()).toBe('Log In')
    expect(selector()?.value).toBe('automatic')
  })
})
