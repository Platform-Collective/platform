// SPDX-License-Identifier: EPL-2.0
import { get, writable } from 'svelte/store'
import type { Writable } from 'svelte/store'
import type { DeviceOptions } from '../types'
import { observeViewport } from '../viewport'

interface ViewportDeviceOptions extends DeviceOptions {
  visibleWidth: number
  visibleHeight: number
  offsetTop: number
  offsetLeft: number
  scale: number
  keyboardBaseline: number
}

describe('viewport updates deviceOptionsStore', () => {
  let dispose: (() => void) | undefined
  let deviceOptionsStore: Writable<ViewportDeviceOptions>
  let visual: EventTarget
  let pointer: EventTarget
  let touch: boolean

  function resize (width: number, height: number): void {
    Object.defineProperties(window, {
      innerWidth: { configurable: true, value: width },
      innerHeight: { configurable: true, value: height }
    })
    Object.assign(visual, { width, height })
    window.dispatchEvent(new Event('resize'))
  }

  function setVisible (height: number, offsetTop = 0, offsetLeft = 0, scale = 1, width = window.innerWidth): void {
    Object.assign(visual, { width, height, offsetTop, offsetLeft, scale })
    visual.dispatchEvent(new Event('resize'))
  }

  function observe (): void {
    // @ts-expect-error The observer accepts deviceOptionsStore once integrated.
    dispose = observeViewport(window, deviceOptionsStore)
  }

  beforeEach(() => {
    dispose = undefined
    touch = false
    pointer = new EventTarget()
    Object.defineProperty(pointer, 'matches', { get: () => touch })
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => pointer })
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 })
    visual = new EventTarget()
    Object.assign(visual, { width: 681, height: 800, offsetTop: 0, offsetLeft: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual })
    deviceOptionsStore = writable({
      docWidth: 681,
      docHeight: 800,
      isPortrait: false,
      isMobile: false,
      navigator: { visible: true, float: false, direction: 'vertical' },
      fontSize: 16,
      size: null,
      sizes: { xs: false, sm: false, md: false, lg: false, xl: false, xxl: false },
      minWidth: false,
      twoRows: false,
      firstDayOfWeek: 1,
      visibleWidth: 681,
      visibleHeight: 800,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
      keyboardBaseline: 800
    })
    resize(681, 800)
  })

  afterEach(() => {
    dispose?.()
    document.body.innerHTML = ''
    jest.restoreAllMocks()
  })

  it('keeps the existing responsive fields without a separate compact rule', () => {
    deviceOptionsStore.set({
      ...get(deviceOptionsStore),
      isMobile: true,
      minWidth: true,
      twoRows: true
    })
    observe()
    resize(480, 800)
    expect(get(deviceOptionsStore)).toMatchObject({
      docWidth: 480,
      isMobile: true,
      minWidth: true,
      twoRows: true
    })
    expect(get(deviceOptionsStore)).not.toHaveProperty('compact')
  })

  it('reads VisualViewport resize, scroll, offsets and pinch scale without changing the baseline', () => {
    observe()
    setVisible(300, 24, 12, 2, 450)
    expect(get(deviceOptionsStore)).toMatchObject({
      docWidth: 681,
      docHeight: 800,
      visibleWidth: 450,
      visibleHeight: 300,
      offsetTop: 24,
      offsetLeft: 12,
      scale: 2,
      keyboardBaseline: 800
    })
    Object.assign(visual, { offsetTop: 64, offsetLeft: 32 })
    visual.dispatchEvent(new Event('scroll'))
    expect(get(deviceOptionsStore)).toMatchObject({ offsetTop: 64, offsetLeft: 32 })
  })

  it('does not notify subscribers for unchanged scroll geometry', () => {
    observe()
    const subscriber = jest.fn()
    deviceOptionsStore.subscribe(subscriber)
    subscriber.mockClear()
    visual.dispatchEvent(new Event('scroll'))
    expect(subscriber).not.toHaveBeenCalled()
    Object.assign(visual, { offsetTop: 1 })
    visual.dispatchEvent(new Event('scroll'))
    expect(subscriber).toHaveBeenCalledTimes(1)
    visual.dispatchEvent(new Event('scroll'))
    expect(subscriber).toHaveBeenCalledTimes(1)
  })

  it('uses layout client height rather than zoomed inner height for the keyboard baseline', () => {
    jest.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(700)
    observe()
    resize(450, 350)
    setVisible(350, 0, 0, 2)
    expect(get(deviceOptionsStore)).toMatchObject({ keyboardBaseline: 700, visibleHeight: 350, scale: 2 })
  })

  it('updates the keyboard baseline on rotation', () => {
    touch = true
    resize(900, 700)
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 350)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(700)
    resize(700, 900)
    expect(get(deviceOptionsStore)).toMatchObject({ visibleWidth: 700, visibleHeight: 900, keyboardBaseline: 900 })
  })

  it.each(['input', 'textarea', 'contenteditable'])(
    'stabilizes the baseline during %s editing and remeasures rotation',
    (tag) => {
      touch = true
      resize(900, 700)
      observe()
      const editor = document.createElement(tag === 'contenteditable' ? 'div' : tag)
      if (tag === 'contenteditable') {
        editor.setAttribute('contenteditable', 'true')
        editor.tabIndex = 0
      }
      document.body.append(editor)
      editor.focus()
      resize(900, 350)
      setVisible(350)
      expect(get(deviceOptionsStore)).toMatchObject({ keyboardBaseline: 700, visibleHeight: 350 })
      editor.blur()
      resize(900, 400)
      expect(get(deviceOptionsStore).keyboardBaseline).toBe(700)
      resize(900, 700)
      resize(900, 480)
      expect(get(deviceOptionsStore).keyboardBaseline).toBe(480)
      editor.focus()
      resize(700, 900)
      expect(get(deviceOptionsStore)).toMatchObject({ visibleWidth: 700, keyboardBaseline: 900 })
    }
  )

  it('does not mistake non-text inputs or desktop resizing for a keyboard', () => {
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    document.body.append(checkbox)
    checkbox.focus()
    observe()
    resize(900, 400)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(400)
    checkbox.blur()
    resize(900, 600)
    resize(900, 450)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(450)
  })

  it.each(['input', 'textarea', 'contenteditable'])(
    'tracks desktop height changes while %s is focused and after blur',
    (tag) => {
      resize(900, 800)
      observe()
      const editor = document.createElement(tag === 'contenteditable' ? 'div' : tag)
      if (tag === 'contenteditable') {
        editor.setAttribute('contenteditable', 'true')
        editor.tabIndex = 0
      }
      document.body.append(editor)
      editor.focus()
      resize(900, 400)
      expect(get(deviceOptionsStore)).toMatchObject({ visibleWidth: 900, keyboardBaseline: 400 })
      editor.blur()
      resize(900, 500)
      expect(get(deviceOptionsStore).keyboardBaseline).toBe(500)
      resize(900, 300)
      expect(get(deviceOptionsStore).keyboardBaseline).toBe(300)
    }
  )

  it('tracks focused desktop resizing without VisualViewport', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: null })
    resize(900, 800)
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(deviceOptionsStore)).toMatchObject({ keyboardBaseline: 400, visibleHeight: 400 })
    editor.blur()
    resize(900, 500)
    expect(get(deviceOptionsStore)).toMatchObject({ keyboardBaseline: 500, visibleHeight: 500 })
  })

  it('releases the keyboard baseline on orientation changes even at the same width', () => {
    touch = true
    resize(900, 800)
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(800)
    window.dispatchEvent(new Event('orientationchange'))
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(400)
    editor.blur()
    resize(900, 350)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(350)
  })

  it('releases the keyboard baseline when width changes while closing', () => {
    touch = true
    resize(900, 800)
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(800)
    editor.blur()
    resize(901, 450)
    expect(get(deviceOptionsStore)).toMatchObject({ visibleWidth: 901, keyboardBaseline: 450 })
    resize(901, 350)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(350)
  })

  it('releases a keyboard baseline immediately when touch capability disappears and can enter again', () => {
    touch = true
    resize(900, 800)
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(800)
    touch = false
    pointer.dispatchEvent(new Event('change'))
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(400)
    resize(900, 350)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(350)
    editor.blur()
    resize(900, 700)
    touch = true
    pointer.dispatchEvent(new Event('change'))
    editor.focus()
    resize(900, 300)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(700)
  })

  it('recognizes touch points without a coarse pointer', () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 1 })
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(681, 300)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(800)
    editor.blur()
    resize(681, 400)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(800)
    resize(681, 800)
    resize(681, 500)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(500)
  })

  it.each(['checkbox', 'readonly', 'none'])('tracks touch height changes with %s focus', (kind) => {
    touch = true
    observe()
    const editor = document.createElement('input')
    editor.type = kind === 'checkbox' ? 'checkbox' : 'text'
    editor.readOnly = kind === 'readonly'
    document.body.append(editor)
    if (kind !== 'none') editor.focus()
    resize(681, 300)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(300)
  })

  it('falls back to inner dimensions without VisualViewport and retains the keyboard baseline', () => {
    touch = true
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: null })
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(681, 300)
    expect(get(deviceOptionsStore)).toMatchObject({
      docWidth: 681,
      docHeight: 800,
      visibleWidth: 681,
      visibleHeight: 300,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
      keyboardBaseline: 800
    })
  })

  it('removes every listener on dispose, including repeated disposal', () => {
    const addWindow = jest.spyOn(window, 'addEventListener')
    const removeWindow = jest.spyOn(window, 'removeEventListener')
    const addVisual = jest.spyOn(visual, 'addEventListener')
    const removeVisual = jest.spyOn(visual, 'removeEventListener')
    const addPointer = jest.spyOn(pointer, 'addEventListener')
    const removePointer = jest.spyOn(pointer, 'removeEventListener')
    observe()
    const state = get(deviceOptionsStore)
    dispose?.()
    dispose?.()
    expect(addWindow).toHaveBeenCalledWith('resize', expect.any(Function))
    expect(addVisual).toHaveBeenCalledWith('resize', expect.any(Function))
    expect(addVisual).toHaveBeenCalledWith('scroll', expect.any(Function))
    expect(addPointer).toHaveBeenCalledWith('change', expect.any(Function))
    for (const [added, removed] of [
      [addWindow, removeWindow],
      [addVisual, removeVisual],
      [addPointer, removePointer]
    ]) {
      for (const args of added.mock.calls) expect(removed).toHaveBeenCalledWith(...args)
      expect(removed.mock.calls).toHaveLength(added.mock.calls.length)
    }
    resize(680, 400)
    setVisible(200)
    expect(get(deviceOptionsStore)).toBe(state)
  })

  it('starts with current geometry after disposing an observer with an active keyboard baseline', () => {
    touch = true
    observe()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(681, 300)
    setVisible(300)
    expect(get(deviceOptionsStore).keyboardBaseline).toBe(800)
    dispose?.()
    observe()
    expect(get(deviceOptionsStore)).toMatchObject({ keyboardBaseline: 300, visibleHeight: 300 })
  })
})
