// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const ui = resolve(__dirname, '..')

function loadChip (language: string): ReturnType<typeof componentRuntime> & { Chip: ComponentConstructor } {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(ui, 'chip-empty.svelte')).default
  const tooltip = (): { destroy: () => void } => ({ destroy: () => {} })
  runtime.modules.set('@hcengineering/theme', {
    themeStore: {
      subscribe: (run: (theme: { language: string }) => void) => {
        run({ language })
        return () => {}
      }
    }
  })
  runtime.modules.set('@hcengineering/platform', {
    translateCB: (label: string, _params: unknown, language: string, resolveTranslation: (value: string) => void) => {
      const strings: Record<string, string> = { en: 'Remove', de: 'Entfernen' }
      resolveTranslation(label === 'ui:string:Remove' ? strings[language] : label)
    }
  })
  runtime.modules.set(resolve(ui, 'plugin'), { default: { string: { Remove: 'ui:string:Remove' } } })
  runtime.modules.set(resolve(ui, 'focus'), { registerFocus: () => ({ idx: -1, focusManager: undefined }) })
  runtime.modules.set(resolve(ui, 'tooltips'), { tooltip })
  for (const component of ['Icon.svelte', 'Label.svelte', 'Spinner.svelte']) {
    runtime.modules.set(resolve(ui, 'components', component), { default: empty })
  }
  const ButtonIcon = runtime.load(resolve(ui, 'components', 'ButtonIcon.svelte')).default
  runtime.modules.set(ui, { ButtonIcon, IconClose: empty, tooltip })
  return { ...runtime, Chip: runtime.load(resolve(ui, 'components', 'Chip.svelte')).default as ComponentConstructor }
}

afterEach(() => {
  document.body.innerHTML = ''
})

test.each([
  ['en', 'Remove'],
  ['de', 'Entfernen']
])('names the remove button of a chip in the current language (%s)', async (language, name) => {
  const { Chip, tick } = loadChip(language)
  const remove = jest.fn()
  const chip = new Chip({ target: document.body, props: { label: 'Docs', isRemovable: true } })
  chip.$on('remove', remove)
  await tick()

  const button = document.querySelector('button')
  expect(button?.getAttribute('aria-label')).toBe(name)
  button?.click()
  expect(remove).toHaveBeenCalledTimes(1)

  chip.$set({ isRemovable: false })
  await tick()
  expect(document.querySelector('button')).toBeNull()
  chip.$destroy()
})
