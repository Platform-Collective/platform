// SPDX-License-Identifier: EPL-2.0
import { LanguagePreferenceEvent } from '@hcengineering/platform'
import type * as platform from '@hcengineering/platform'
import { resolve } from 'node:path'
import { writable } from 'svelte/store'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const src = resolve(__dirname, '..')

type LanguageCallback = (id: string) => void

interface SettingsFixture {
  broadcastEvent: jest.Mock
  choose: (id: string) => Promise<void>
  currentLanguage: { set: (value: string) => void }
  destroy: () => void
  setLanguage: jest.Mock
  setPlatformStatus: jest.Mock
}

function setup (current: string, preference: string | null, setLanguage: jest.Mock): SettingsFixture {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(src, 'settings-popup-empty.svelte')).default
  const broadcastEvent = jest.fn().mockResolvedValue(undefined)
  const setPlatformStatus = jest.fn().mockResolvedValue(undefined)
  let languageCallback: LanguageCallback | undefined
  const showPopup = jest.fn(
    (_component: unknown, _props: unknown, _target: unknown, callback: LanguageCallback) => {
      languageCallback = callback
    }
  )
  const currentLanguage = writable(current)
  const languagePreference = writable(preference)

  runtime.modules.set('@hcengineering/platform', {
    ...jest.requireActual<typeof platform>('@hcengineering/platform'),
    broadcastEvent,
    getEmbeddedLabel: (label: string) => label,
    getMetadata: () => ['en', 'de'],
    setPlatformStatus
  })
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
      import { setContext } from 'svelte';
      import SettingsPopup from 'settings-popup-under-test';
      export let contexts;
      for (const [key, value] of Object.entries(contexts)) setContext(key, value);
    </script>
    <SettingsPopup />`,
    resolve(src, 'settings-popup-context.svelte')
  ).default as ComponentConstructor
  const component = new Fixture({
    target: document.body,
    props: {
      contexts: {
        fontsize: { currentFontSize: writable('normal-font'), setFontSize: jest.fn() },
        theme: { currentTheme: writable('theme-system'), setTheme: jest.fn() },
        lang: { currentLanguage, languagePreference, setLanguage },
        emoji: { currentEmoji: writable('emoji-system'), setEmoji: jest.fn() }
      }
    }
  })

  return {
    broadcastEvent,
    currentLanguage,
    setLanguage,
    setPlatformStatus,
    destroy: () => {
      component.$destroy()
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

afterEach(() => {
  document.body.innerHTML = ''
})

it('broadcasts the selected language after the language change succeeds', async () => {
  let finish: () => void = () => {}
  const setLanguage = jest.fn().mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve
    })
  )
  const fixture = setup('en', null, setLanguage)

  try {
    await fixture.choose('de')
    expect(fixture.setLanguage).toHaveBeenCalledWith('de')
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()

    fixture.currentLanguage.set('de')
    finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(fixture.broadcastEvent).toHaveBeenCalledWith(LanguagePreferenceEvent, 'de')
  } finally {
    fixture.destroy()
  }
})

it('reports a failed language change without broadcasting a preference', async () => {
  const setLanguage = jest.fn().mockRejectedValue(new Error('Language loading failed'))
  const fixture = setup('en', null, setLanguage)

  try {
    await fixture.choose('de')
    await Promise.resolve()
    expect(fixture.setPlatformStatus).toHaveBeenCalledTimes(1)
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()
  } finally {
    fixture.destroy()
  }
})

it('broadcasts the language resolved for automatic selection', async () => {
  const setLanguage = jest.fn().mockResolvedValue(undefined)
  const fixture = setup('en', 'en', setLanguage)
  setLanguage.mockImplementation(async (preference: string | null) => {
    if (preference === null) fixture.currentLanguage.set('de')
  })

  try {
    await fixture.choose('automatic')
    await Promise.resolve()
    expect(fixture.setLanguage).toHaveBeenCalledWith(null)
    expect(fixture.broadcastEvent).toHaveBeenCalledWith(LanguagePreferenceEvent, 'de')
  } finally {
    fixture.destroy()
  }
})

it('saves the resolved language when automatic matches the previous fixed language', async () => {
  const setLanguage = jest.fn().mockResolvedValue(undefined)
  const fixture = setup('de', 'de', setLanguage)

  try {
    await fixture.choose('automatic')
    await Promise.resolve()
    expect(fixture.setLanguage).toHaveBeenCalledWith(null)
    expect(fixture.broadcastEvent).toHaveBeenCalledWith(LanguagePreferenceEvent, 'de')
  } finally {
    fixture.destroy()
  }
})

it.each([
  ['de', 'de'],
  ['automatic', null]
])('does not write when the active setting %s is selected again', async (id, preference) => {
  const setLanguage = jest.fn().mockResolvedValue(undefined)
  const fixture = setup('de', preference, setLanguage)

  try {
    await fixture.choose(id)
    expect(fixture.setLanguage).not.toHaveBeenCalled()
    expect(fixture.broadcastEvent).not.toHaveBeenCalled()
  } finally {
    fixture.destroy()
  }
})
