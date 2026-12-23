/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const source = resolve(__dirname, '..')

interface Point {
  screenX: number
  screenY: number
}
type Attractor = (op: () => void, diff?: number) => (event: MouseEvent) => void

describe('mouseAttractor', () => {
  const runtime = componentRuntime()
  runtime.modules.set('@hcengineering/core', {})
  runtime.modules.set('@hcengineering/platform', {})
  runtime.modules.set('autolinker', { default: {} })
  runtime.modules.set('.', {})
  runtime.modules.set('..', { default: {} })
  runtime.modules.set('./components/RootStatusComponent.svelte', { default: undefined })
  runtime.modules.set('svelte/store', { writable: () => ({}) })
  const mouseAttractor = runtime.load(resolve(source, 'utils.ts')).mouseAttractor as Attractor
  const marked: string[] = []
  let rows: HTMLElement[] = []
  let at: Element = document.body

  /** What a browser sends: the enter events of the new elements first, the move itself last. */
  function enter (target: Element, point: Point): void {
    const row = target.closest('[data-row]')
    const left = row !== null && !row.contains(at)
    at = target
    target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, ...point }))
    if (left) row?.dispatchEvent(new MouseEvent('mouseenter', point))
  }
  function move (target: Element, y: number, x = 100): void {
    const point = { screenX: x, screenY: y }
    if (target !== at) enter(target, point)
    target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, ...point }))
  }
  const text = (index: number): Element => rows[index].firstElementChild as Element

  beforeEach(() => {
    document.body.innerHTML = '<div id="outside"></div>'
    rows = ['a', 'b', 'c'].map((name) => {
      const row = document.createElement('div')
      row.dataset.row = name
      row.innerHTML = `<a href="#${name}">${name}</a>`
      const handler = mouseAttractor(() => marked.push(name))
      row.addEventListener('mouseover', handler)
      row.addEventListener('mouseenter', handler)
      return document.body.appendChild(row)
    })
    move(document.querySelector('#outside') as Element, 0)
    marked.length = 0
  })

  it('serves the row of a text, however the pointer got there', () => {
    // Over the border of a row onto its text, and from there straight to the texts of the next rows.
    move(rows[0], 20)
    move(text(0), 30)
    expect(marked.at(-1)).toBe('a')
    move(text(1), 80)
    expect(marked.at(-1)).toBe('b')
    move(text(2), 130)
    expect(marked.at(-1)).toBe('c')
    move(text(0), 30)
    expect(marked.at(-1)).toBe('a')
  })

  it('serves a row that the pointer crosses into slowly', () => {
    move(text(0), 30)
    for (const y of [31, 32, 33, 34, 35]) move(y < 32 ? text(0) : text(1), y)
    expect(marked.at(-1)).toBe('b')
  })

  it('leaves a row alone that comes under the resting pointer', () => {
    move(rows[0], 20)
    // Inside the text the pointer travels on without another enter event before it rests.
    move(text(0), 30)
    move(text(0), 45)
    marked.length = 0
    // The keyboard scrolls the list: the browser reports the new rows at the unchanged place.
    enter(text(1), { screenX: 100, screenY: 45 })
    enter(text(2), { screenX: 100, screenY: 45 })
    // A bump of the desk is not a move either.
    move(text(2), 46)
    expect(marked).toEqual([])
    move(text(2), 50)
    expect(marked).toEqual(['c'])
  })

  it('serves the row that the wheel brings under the pointer, until the next key', () => {
    move(text(0), 30)
    marked.length = 0
    const rest = { screenX: 100, screenY: 30 }
    text(0).dispatchEvent(new Event('wheel', { bubbles: true }))
    enter(text(1), rest)
    enter(text(2), rest)
    expect(marked).toEqual(['b', 'c'])
    text(2).dispatchEvent(new Event('keydown', { bubbles: true }))
    enter(text(0), rest)
    expect(marked).toEqual(['b', 'c'])
  })

  it('serves one entry into a row once', () => {
    move(text(0), 30)
    expect(marked).toEqual(['a'])
  })
})

describe('tooltips and the rest of the page', () => {
  it('reports a tooltip to the tooltips and not to the popups', () => {
    const runtime = componentRuntime()
    runtime.modules.set('@hcengineering/analytics', { Analytics: {} })
    runtime.modules.set('@hcengineering/platform', {})
    runtime.modules.set('./overlay', { setOverlayPopupReconciler: () => {} })
    const { modalStore } = runtime.load(resolve(source, 'modals.ts')) as {
      modalStore: { set: (value: unknown[]) => void, update: (change: (value: unknown[]) => unknown[]) => void }
    }
    const { popupstore, dockStore } = runtime.load(resolve(source, 'popups.ts')) as Record<
      'popupstore' | 'dockStore',
      { subscribe: (run: (value: any) => void) => () => void }
    >
    const seen: unknown[][] = []
    const docked: unknown[] = []
    const stops = [
      popupstore.subscribe((value) => seen.push(value)),
      dockStore.subscribe((value) => docked.push(value))
    ]
    expect(seen).toEqual([[]])

    const tooltip = { type: 'tooltip', label: 'Title' }
    modalStore.update((modals) => {
      modals.push(tooltip)
      return modals
    })
    modalStore.update((modals) => modals.filter((modal) => modal !== tooltip))
    expect(seen).toHaveLength(1)

    const popup: { type: string, id: string, dock?: boolean } = { type: 'popup', id: 'one' }
    modalStore.update((modals) => [...modals, popup])
    expect(seen.at(-1)).toEqual([popup])
    // Docking changes the popup itself and passes the same list on.
    modalStore.update((modals) => {
      popup.dock = true
      return modals
    })
    expect(seen).toHaveLength(3)
    expect(docked.at(-1)).toBe(popup)
    modalStore.set([tooltip])
    expect(seen.at(-1)).toEqual([])
    expect(docked.at(-1)).toBeUndefined()
    stops.forEach((stop) => {
      stop()
    })
  })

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
