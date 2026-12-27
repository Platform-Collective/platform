// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { readable } from 'svelte/store'

import { panelstore } from '../panelup'
import { fitPopupElement, popupstore } from '../popups'
import type { AnyComponent } from '../types'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

test('fits a phone content panel to the content area and follows its resize', async () => {
  const ui = resolve(__dirname, '..')
  const runtime = componentRuntime()
  const empty = { default: runtime.evaluate('', resolve(ui, 'test-panel.svelte')).default }
  runtime.modules.set(resolve(ui, 'components/Spinner.svelte'), empty)
  runtime.modules.set('@hcengineering/platform', {
    getResourceC: (_id: AnyComponent, callback: (component: unknown) => void) => {
      callback(empty.default)
    }
  })
  runtime.modules.set(resolve(ui, 'panelup'), { panelstore, closePanel: jest.fn() })
  runtime.modules.set(resolve(ui, 'popups'), { fitPopupElement, popupstore })

  const userAgent = jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Android 13; Mobile)')
  runtime.modules.set(ui, {})
  runtime.modules.set(resolve(ui, '..'), {})
  runtime.modules.set('@hcengineering/core', {})
  runtime.modules.set('autolinker', {})
  runtime.modules.set(resolve(ui, 'components/RootStatusComponent.svelte'), empty)
  const { checkMobile } = runtime.load(resolve(ui, 'utils.ts')) as { checkMobile: () => boolean }
  let resizeContent = (): void => {}
  runtime.modules.set(ui, {
    deviceOptionsStore: readable({ isMobile: checkMobile(), docWidth: 390 }),
    resizeObserver: (_element: HTMLElement, callback: () => void) => {
      resizeContent = callback
    }
  })

  const contentPanel = document.createElement('main')
  const bounds = jest.spyOn(contentPanel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 114, 390, 650))
  const Panel = runtime.load(resolve(ui, 'components/PanelInstance.svelte')).default as ComponentConstructor
  const panel = new Panel({ target: document.body, props: { contentPanel } })
  try {
    expect(checkMobile()).toBe(true)
    panelstore.set({
      panel: {
        component: 'test:component:Panel' as AnyComponent,
        _id: 'test',
        _class: 'test',
        element: 'content'
      }
    })
    await runtime.tick()

    const view = document.querySelector<HTMLElement>('.panel-instance')
    if (view === null) throw new Error('The content panel did not render')
    const { style } = view
    expect([style.top, style.left, style.width, style.height]).toEqual(['114px', '0px', '390px', '650px'])

    bounds.mockReturnValue(new DOMRect(0, 70, 390, 694))
    resizeContent()
    await runtime.tick()
    expect([style.top, style.left, style.width, style.height]).toEqual(['70px', '0px', '390px', '694px'])
  } finally {
    panel.$destroy()
    panelstore.set({})
    userAgent.mockRestore()
  }
})
