/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor, type MountedComponent } from './svelte-component'

const source = resolve(__dirname, '..')

describe('Scroller masks', () => {
  let component: MountedComponent | undefined

  async function mountScroller(horizontal: boolean): Promise<HTMLElement> {
    const runtime = componentRuntime()
    const stub = { default: runtime.evaluate('', 'empty.svelte').default }
    const { writable } = runtime.load(resolve(__dirname, '../../node_modules/svelte/src/runtime/store/index.js')) as {
      writable: <T>(value: T) => { set: (value: T) => void, subscribe: (run: (value: T) => void) => () => void }
    }
    runtime.modules.set('@hcengineering/theme', { themeStore: writable({ fontSize: 16 }) })
    runtime.modules.set('../resize', { resizeObserver: () => ({}) })
    runtime.modules.set('../tooltips', { closeTooltip: jest.fn(), tooltipstore: writable({}) })
    runtime.modules.set('../types', { defaultSP: {} })
    runtime.modules.set('../utils', {
      DelayedCaller: class {
        call(op: () => void): void {
          op()
        }
      }
    })
    for (const id of ['DownOutline', 'HalfUpDown', 'UpOutline', 'NavPrev']) {
      runtime.modules.set(`./icons/${id}.svelte`, stub)
    }
    const Scroller = runtime.load(resolve(source, 'components/Scroller.svelte')).default as ComponentConstructor
    document.body.innerHTML = ''
    component = new Scroller({ target: document.body, props: { horizontal, noFade: false } })
    await runtime.tick()
    const scroll = document.querySelector(horizontal ? '.horizontalBox' : '.scroll') as HTMLElement
    document.querySelector('.scroll')?.dispatchEvent(new Event('scroll'))
    await runtime.tick()
    return scroll
  }

  afterEach(() => {
    component?.$destroy()
    component = undefined
  })

  it('leaves a vertical scroller without faded edges unmasked', async () => {
    const scroll = await mountScroller(false)
    expect(scroll.style.webkitMaskImage).toBe('')
  })

  it('leaves a horizontal scroller without faded edges unmasked', async () => {
    const scroll = await mountScroller(true)
    expect(scroll.style.webkitMaskImage).toBe('')
  })
})
