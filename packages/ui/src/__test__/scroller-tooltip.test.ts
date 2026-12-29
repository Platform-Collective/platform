// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const source = resolve(__dirname, '..')

describe('tooltips and the rest of the page', () => {
  it('does not lay out a scroller again for each tooltip and still closes the tooltip on scroll', async () => {
    const runtime = componentRuntime()
    const stub = { default: runtime.evaluate('', 'empty.svelte').default }
    const { writable } = runtime.load(resolve(__dirname, '../../node_modules/svelte/src/runtime/store/index.js')) as {
      writable: <T>(value: T) => { set: (value: T) => void, subscribe: (run: (value: T) => void) => () => void }
    }
    const tooltipstore = writable<Record<string, unknown>>({})
    const closeTooltip = jest.fn()
    runtime.modules.set('@hcengineering/theme', { themeStore: writable({ fontSize: 16 }) })
    runtime.modules.set('../resize', { resizeObserver: () => ({}) })
    runtime.modules.set('../tooltips', { closeTooltip, tooltip: () => ({}), tooltipstore })
    runtime.modules.set('../types', { defaultSP: {} })
    runtime.modules.set('../utils', {
      DelayedCaller: class {
        call (): void {}
      }
    })
    runtime.modules.set('../plugin', { default: { string: {} } })
    for (const id of ['DownOutline', 'HalfUpDown', 'UpOutline', 'NavPrev']) {
      runtime.modules.set(`./icons/${id}.svelte`, stub)
    }
    runtime.modules.set('./Label.svelte', stub)
    const Scroller = runtime.load(resolve(source, 'components/Scroller.svelte')).default as ComponentConstructor
    document.body.innerHTML = ''
    const component = new Scroller({ target: document.body, props: { checkForHeaders: true } })
    await runtime.tick()
    const scroll = document.querySelector('.scroll') as HTMLElement
    const read = jest.fn(() => 0)
    // Each read of the scroll position in an update makes the browser lay out the page at once.
    Object.defineProperty(scroll, 'scrollTop', { configurable: true, get: read, set: () => {} })

    tooltipstore.set({ label: 'Title', kind: 'tooltip' })
    await runtime.tick()
    expect(read).not.toHaveBeenCalled()

    scroll.dispatchEvent(new Event('scroll'))
    expect(closeTooltip).toHaveBeenCalledTimes(1)
    tooltipstore.set({ component: 'menu', kind: 'submenu' })
    scroll.dispatchEvent(new Event('scroll'))
    expect(closeTooltip).toHaveBeenCalledTimes(1)
    component.$destroy()
  })
})
