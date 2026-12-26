// SPDX-License-Identifier: EPL-2.0
import { LanguagePreferenceEvent } from '@hcengineering/platform'
import type * as platform from '@hcengineering/platform'
import { resolve } from 'node:path'
import { writable } from 'svelte/store'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const src = resolve(__dirname, '..')
const themeSrc = resolve(src, '../../theme/src')

function deferred (): { promise: Promise<void>, finish: () => void, fail: (error: Error) => void } {
  let finish: () => void = () => {}
  let fail: (error: Error) => void = () => {}
  const promise = new Promise<void>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  return { promise, finish, fail }
}

type LanguageCallback = (id: string) => void

interface SettingsFixture {
  broadcastEvent: jest.Mock
  choose: (id: string) => Promise<void>
  destroy: () => void
  loadPluginStrings: jest.Mock
  setPlatformStatus: jest.Mock
}

async function setup (preference: string | null, browserLanguage = 'en'): Promise<SettingsFixture> {
  const language = jest.spyOn(navigator, 'languages', 'get').mockReturnValue([browserLanguage])
  localStorage.setItem('theme', 'theme-light')
  if (preference !== null) localStorage.setItem('lang', preference)
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(src, 'settings-popup-empty.svelte')).default
  const broadcastEvent = jest.fn().mockResolvedValue(undefined)
  const setPlatformStatus = jest.fn().mockResolvedValue(undefined)
  let languageCallback: LanguageCallback | undefined
  const showPopup = jest.fn((_component: unknown, _props: unknown, _target: unknown, callback: LanguageCallback) => {
    languageCallback = callback
  })
  const loadPluginStrings = jest.fn().mockResolvedValue(undefined)

  runtime.modules.set('@hcengineering/platform', {
    ...jest.requireActual<typeof platform>('@hcengineering/platform'),
    broadcastEvent,
    getEmbeddedLabel: (label: string) => label,
    getMetadata: () => ['en', 'de'],
    loadPluginStrings,
    setPlatformStatus
  })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { setTag: jest.fn() } })
  runtime.modules.set('@hcengineering/platform-rig/profiles/ui/svelte', {})
  runtime.modules.set('theme-under-test', runtime.load(resolve(themeSrc, 'Theme.svelte')))
  runtime.modules.set(src, {
    default: { metadata: { Languages: 'ui:metadata:Languages' }, string: {} },
    Html: empty,
    Icon: empty,
    Label: empty,
    ModernPopup: empty,
    IconCalendar: empty,
    showPopup,
    deviceOptionsStore: writable({}),
    modalStore: writable({}),
    eventToHTMLElement: () => document.body,
    getLocalWeekStart: () => 1,
    hasLocalWeekStart: () => true
  })
  for (const component of [
    'components/internal/icons/FontSize.svelte',
    'components/internal/icons/Language.svelte',
    'components/internal/ThemeButton.svelte',
    'components/internal/icons/EmojiStyle.svelte'
  ]) {
    runtime.modules.set(resolve(src, component), { default: empty })
  }
  runtime.modules.set(
    'settings-popup-under-test',
    runtime.load(resolve(src, 'components/internal/SettingsPopup.svelte'))
  )
  const Fixture = runtime.evaluate(
    `<script>
      import Theme from 'theme-under-test';
      import SettingsPopup from 'settings-popup-under-test';
    </script>
    <Theme><SettingsPopup /></Theme>`,
    resolve(src, 'settings-popup-context.svelte')
  ).default as ComponentConstructor
  const component = new Fixture({ target: document.body })
  await runtime.tick()
  loadPluginStrings.mockClear()

  return {
    broadcastEvent,
    loadPluginStrings,
    setPlatformStatus,
    destroy: () => {
      component.$destroy()
      language.mockRestore()
    },
    choose: async (id) => {
      document.querySelectorAll('button')[2].click()
      await runtime.tick()
      if (languageCallback === undefined) throw new Error('The language popup did not open')
      languageCallback(id)
      await runtime.tick()
      await Promise.resolve()
    }
  }
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
  jest.restoreAllMocks()
})

it('broadcasts the selected language after the language change succeeds', async () => {
  const change = deferred()
  const fixture = await setup(null)
  fixture.loadPluginStrings.mockReturnValueOnce(change.promise)

  try {
    await fixture.choose('de')
    expect(fixture.loadPluginStrings.mock.calls).toEqual([['de']])
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()

    change.finish()
    await settle()
    expect(fixture.broadcastEvent.mock.calls).toEqual([[LanguagePreferenceEvent, 'de']])
  } finally {
    fixture.destroy()
  }
})

it('reports a failed language change without broadcasting a preference', async () => {
  const fixture = await setup(null)
  fixture.loadPluginStrings.mockRejectedValueOnce(new Error('Language loading failed'))

  try {
    await fixture.choose('de')
    await settle()
    expect(fixture.setPlatformStatus).toHaveBeenCalledTimes(1)
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()
  } finally {
    fixture.destroy()
  }
})

it.each(['failure', 'success'])('waits for the latest selection before publishing on %s', async (outcome) => {
  const first = deferred()
  const second = deferred()
  const fixture = await setup(null, 'de-AT')
  fixture.loadPluginStrings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

  try {
    await fixture.choose('en')
    await fixture.choose('automatic')
    expect(fixture.loadPluginStrings.mock.calls).toEqual([['en'], ['de']])

    first.finish()
    await settle()
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()

    if (outcome === 'success') second.finish()
    else second.fail(new Error('Language loading failed'))
    await settle()

    expect(fixture.broadcastEvent.mock.calls).toEqual(outcome === 'success' ? [[LanguagePreferenceEvent, 'de']] : [])
    expect(fixture.setPlatformStatus).toHaveBeenCalledTimes(outcome === 'failure' ? 1 : 0)
  } finally {
    fixture.destroy()
  }
})

it('saves the resolved language when automatic matches the previous fixed language', async () => {
  const fixture = await setup('de', 'de-AT')

  try {
    await fixture.choose('automatic')
    await settle()
    expect(fixture.loadPluginStrings.mock.calls).toEqual([['de']])
    expect(fixture.broadcastEvent.mock.calls).toEqual([[LanguagePreferenceEvent, 'de']])
  } finally {
    fixture.destroy()
  }
})

it.each([
  ['de', 'de'],
  ['automatic', null]
])('does not write when the active setting %s is selected again', async (id, preference) => {
  const fixture = await setup(preference, 'de-AT')

  try {
    await fixture.choose(id)
    expect(fixture.loadPluginStrings).not.toHaveBeenCalled()
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()
  } finally {
    fixture.destroy()
  }
})
