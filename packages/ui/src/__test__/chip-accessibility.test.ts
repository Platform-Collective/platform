// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const ui = resolve(__dirname, '..')

function loadChip (language: string): ReturnType<typeof componentRuntime> & {
  Chip: ComponentConstructor
  tooltipAction: jest.Mock
} {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(ui, 'chip-empty.svelte')).default
  const tooltipAction = jest.fn((): { destroy: () => void } => ({ destroy: () => {} }))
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
  runtime.modules.set(resolve(ui, 'tooltips'), { tooltip: tooltipAction })
  for (const component of ['Icon.svelte', 'Label.svelte', 'Spinner.svelte']) {
    runtime.modules.set(resolve(ui, 'components', component), { default: empty })
  }
  const ButtonIcon = runtime.load(resolve(ui, 'components', 'ButtonIcon.svelte')).default
  runtime.modules.set(ui, { ButtonIcon, IconClose: empty, tooltip: tooltipAction })
  const Chip = runtime.load(resolve(ui, 'components', 'Chip.svelte')).default as ComponentConstructor
  return { ...runtime, Chip, tooltipAction }
}

afterEach(() => {
  document.body.innerHTML = ''
})

test.each([
  ['en', 'Remove'],
  ['de', 'Entfernen']
])('names the remove button of a chip with its value in the current language (%s)', async (language, remove) => {
  const { Chip, tick, tooltipAction } = loadChip(language)
  const showDocs = { label: 'docs' }
  const docs = new Chip({
    target: document.body,
    props: { label: 'Docs', isRemovable: true, tooltip: showDocs }
  })
  const design = new Chip({ target: document.body, props: { label: 'Design', isRemovable: true } })
  const removeDocs = jest.fn()
  docs.$on('remove', removeDocs)
  await tick()

  const buttons = document.querySelectorAll('button')
  const docsButton = buttons[0]
  const designButton = buttons[1]
  expect(docsButton?.getAttribute('aria-label')).toBe(`${remove}: Docs`)
  expect(designButton?.getAttribute('aria-label')).toBe(`${remove}: Design`)
  expect(document.querySelector('.chip-label')?.textContent).toBe('Docs')
  expect(tooltipAction).toHaveBeenCalledWith(docsButton, undefined)
  expect(tooltipAction).toHaveBeenCalledWith(document.querySelector('.chip'), showDocs)
  docsButton?.click()
  expect(removeDocs).toHaveBeenCalledTimes(1)

  docs.$set({ label: 'Platform' })
  await tick()
  expect(docsButton?.getAttribute('aria-label')).toBe(`${remove}: Platform`)
  expect(designButton?.getAttribute('aria-label')).toBe(`${remove}: Design`)

  docs.$set({ isRemovable: false })
  await tick()
  expect(document.querySelectorAll('button')).toHaveLength(1)
  expect(document.querySelector('button')).toBe(designButton)
  docs.$destroy()
  design.$destroy()
})
