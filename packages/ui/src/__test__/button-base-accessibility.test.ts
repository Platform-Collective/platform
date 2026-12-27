// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const ui = resolve(__dirname, '..')

function fixture (): ReturnType<typeof componentRuntime> & {
  icon: unknown
  translateCB: jest.Mock
  tooltipAction: jest.Mock
} {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(ui, 'button-base-empty.svelte')).default
  runtime.modules.set('@hcengineering/theme', {
    themeStore: {
      subscribe: (run: (theme: { language: string }) => void) => {
        run({ language: 'en' })
        return () => {}
      }
    }
  })
  runtime.modules.set(resolve(ui, 'focus'), { registerFocus: () => ({ idx: -1, focusManager: undefined }) })
  const tooltipAction = jest.fn((): { destroy: () => void } => ({ destroy: () => {} }))
  runtime.modules.set(resolve(ui, 'tooltips'), { tooltip: tooltipAction })
  const translateCB = jest.fn(
    (
      _label: string,
      params: Record<string, string>,
      _language: string,
      resolveTranslation: (value: string) => void
    ) => {
      resolveTranslation(`Open ${params.name}`)
    }
  )
  runtime.modules.set('@hcengineering/platform', { translateCB })
  for (const component of ['Icon.svelte', 'Label.svelte', 'Spinner.svelte']) {
    runtime.modules.set(resolve(ui, 'components', component), { default: empty })
  }
  return { ...runtime, icon: empty, translateCB, tooltipAction }
}

afterEach(() => {
  document.body.innerHTML = ''
})

test.each(['ButtonBase', 'ModernButton'])('%s names an icon-only button from its tooltip', async (component) => {
  const runtime = fixture()
  const Button = runtime.load(resolve(ui, 'components', `${component}.svelte`)).default as ComponentConstructor
  const button = new Button({
    target: document.body,
    props: {
      kind: 'secondary',
      size: 'large',
      type: 'type-button-icon',
      icon: runtime.icon,
      tooltip: { label: 'open', props: { name: 'issue' } }
    }
  })
  await runtime.tick()
  expect(document.querySelector('button')?.getAttribute('aria-label')).toBe('Open issue')
  button.$set({ title: 'Open issue details' })
  await runtime.tick()
  expect(document.querySelector('button')?.getAttribute('aria-label')).toBeNull()
  button.$set({ title: undefined, tooltip: { component: runtime.icon } })
  await runtime.tick()
  expect(document.querySelector('button')?.getAttribute('aria-label')).toBeNull()
  expect(runtime.translateCB).toHaveBeenCalledTimes(1)
  button.$destroy()
})

test('ModernButton leaves accessible naming to visible slot text', async () => {
  const runtime = fixture()
  const View = runtime.evaluate(
    `<script>
      import ModernButton from './components/ModernButton.svelte';
      export let icon;
    </script>
    <ModernButton {icon} tooltip={{ label: 'open', props: { name: 'issue' } }}>Open details</ModernButton>`,
    resolve(ui, 'button-slot-fixture.svelte')
  ).default as ComponentConstructor
  const component = new View({ target: document.body, props: { icon: runtime.icon } })

  await runtime.tick()
  const button = document.querySelector('button')
  expect(button?.textContent?.trim()).toBe('Open details')
  expect(button?.getAttribute('aria-label')).toBeNull()
  expect(runtime.translateCB).not.toHaveBeenCalled()
  component.$destroy()
})

test('ButtonBase uses an already translated label as accessible name without translating it', async () => {
  const runtime = fixture()
  const Button = runtime.load(resolve(ui, 'components', 'ButtonBase.svelte')).default as ComponentConstructor
  const button = new Button({
    target: document.body,
    props: {
      kind: 'secondary',
      size: 'large',
      type: 'type-button-icon',
      icon: runtime.icon,
      accessibleLabel: 'Copy workspace ID'
    }
  })
  await runtime.tick()
  const element = document.querySelector('button')
  expect(element?.getAttribute('aria-label')).toBe('Copy workspace ID')
  expect(runtime.translateCB).not.toHaveBeenCalled()
  expect(runtime.tooltipAction).toHaveBeenCalledTimes(1)
  expect(runtime.tooltipAction).toHaveBeenCalledWith(element, undefined)
  button.$destroy()
})

test('ButtonBase keeps an already translated label when a tooltip is passed', async () => {
  const runtime = fixture()
  const Button = runtime.load(resolve(ui, 'components', 'ButtonBase.svelte')).default as ComponentConstructor
  const tooltip = { label: 'open', props: { name: 'issue' } }
  const button = new Button({
    target: document.body,
    props: {
      kind: 'secondary',
      size: 'large',
      type: 'type-button-icon',
      icon: runtime.icon,
      accessibleLabel: 'Copy workspace ID',
      tooltip
    }
  })
  await runtime.tick()
  const element = document.querySelector('button')
  expect(element?.getAttribute('aria-label')).toBe('Copy workspace ID')
  expect(runtime.translateCB).not.toHaveBeenCalled()
  expect(runtime.tooltipAction).toHaveBeenCalledTimes(1)
  expect(runtime.tooltipAction).toHaveBeenCalledWith(element, tooltip)
  button.$destroy()
})
