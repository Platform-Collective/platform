// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { readable } from 'svelte/store'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const ui = resolve(__dirname, '..')

test.each(['ButtonBase', 'ModernButton'])('%s names an icon-only button from its tooltip', async (component) => {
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
  const Button = runtime.load(resolve(ui, 'components', `${component}.svelte`)).default as ComponentConstructor
  const button = new Button({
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
