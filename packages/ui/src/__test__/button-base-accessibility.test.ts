// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { readable } from 'svelte/store'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const ui = resolve(__dirname, '..')

test('ButtonBase exposes the translated tooltip for an icon-only button', async () => {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(ui, 'button-base-empty.svelte')).default
  runtime.modules.set('@hcengineering/theme', { themeStore: readable({ language: 'en' }) })
  runtime.modules.set(resolve(ui, 'focus'), { registerFocus: () => ({ idx: -1, focusManager: undefined }) })
  runtime.modules.set(resolve(ui, 'tooltips'), { tooltip: () => ({ destroy: () => {} }) })
  const translateCB = jest.fn(
    (_label: string, params: Record<string, string>, _language: string, callback: (value: string) => void) => {
      callback(`Open ${params.name}`)
    }
  )
  runtime.modules.set('@hcengineering/platform', { translateCB })
  for (const component of ['Icon.svelte', 'Label.svelte', 'Spinner.svelte']) {
    runtime.modules.set(resolve(ui, 'components', component), { default: empty })
  }
  const ButtonBase = runtime.load(resolve(ui, 'components/ButtonBase.svelte')).default as ComponentConstructor
  const button = new ButtonBase({
    target: document.body,
    props: {
      kind: 'secondary',
      size: 'large',
      type: 'type-button-icon',
      icon: empty,
      tooltip: { label: 'open', props: { name: 'issue' } }
    }
  })
  await runtime.tick()
  expect(document.querySelector('button')?.getAttribute('aria-label')).toBe('Open issue')
  button.$set({ title: 'Open issue details' })
  await runtime.tick()
  expect(document.querySelector('button')?.getAttribute('aria-label')).toBeNull()
  button.$set({ title: undefined, tooltip: { component: empty } })
  await runtime.tick()
  expect(document.querySelector('button')?.getAttribute('aria-label')).toBeNull()
  expect(translateCB).toHaveBeenCalledTimes(1)
  button.$destroy()
})
