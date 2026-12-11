// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import { observeViewport, viewportStore } from '../viewport'

describe('viewport separates layout from visible height', () => {
  let dispose: () => void
  let visual: EventTarget
  let pointer: EventTarget
  let touch: boolean

  function resize (width: number, height: number): void {
    Object.defineProperties(window, {
      innerWidth: { configurable: true, value: width },
      innerHeight: { configurable: true, value: height }
    })
    window.dispatchEvent(new Event('resize'))
  }

  function setVisible (height: number, offsetTop = 0, offsetLeft = 0, scale = 1): void {
    Object.assign(visual, { height, offsetTop, offsetLeft, scale })
    visual.dispatchEvent(new Event('resize'))
  }

  beforeEach(() => {
    touch = false
    pointer = new EventTarget()
    Object.defineProperty(pointer, 'matches', { get: () => touch })
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => pointer })
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 })
    visual = new EventTarget()
    Object.assign(visual, { height: 800, offsetTop: 0, offsetLeft: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual })
    resize(681, 800)
  })

  afterEach(() => {
    dispose?.()
    document.body.innerHTML = ''
    jest.restoreAllMocks()
  })

  it('reacts at 680/681 and preserves all existing width boundaries', () => {
    dispose = observeViewport(window)
    expect(get(viewportStore).compact).toBe(false)
    for (const width of [480, 481, 680, 681, 720, 721, 760, 761, 900, 901, 1024, 1025, 1208, 1209, 680]) {
      resize(width, 800)
      expect(get(viewportStore)).toMatchObject({ layoutWidth: width, compact: width <= 680 })
    }
  })

  it('reads VisualViewport resize, scroll, offsets and pinch scale without changing layout', () => {
    dispose = observeViewport(window)
    setVisible(300, 24, 12, 2)
    expect(get(viewportStore)).toEqual({
      layoutWidth: 681,
      layoutHeight: 800,
      visibleHeight: 300,
      offsetTop: 24,
      offsetLeft: 12,
      scale: 2,
      compact: false
    })
    Object.assign(visual, { offsetTop: 64, offsetLeft: 32 })
    visual.dispatchEvent(new Event('scroll'))
    expect(get(viewportStore)).toMatchObject({ offsetTop: 64, offsetLeft: 32 })
  })

  it('uses layout client dimensions rather than zoomed inner dimensions', () => {
    jest.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(900)
    jest.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(700)
    dispose = observeViewport(window)
    resize(450, 350)
    setVisible(350, 0, 0, 2)
    expect(get(viewportStore)).toMatchObject({ layoutWidth: 900, layoutHeight: 700, compact: false })
  })

  it('uses touch capability for landscape and updates on rotation', () => {
    resize(900, 480)
    dispose = observeViewport(window)
    expect(get(viewportStore).compact).toBe(false)
    touch = true
    pointer.dispatchEvent(new Event('change'))
    expect(get(viewportStore).compact).toBe(true)
    resize(900, 481)
    expect(get(viewportStore).compact).toBe(false)
    resize(480, 900)
    expect(get(viewportStore)).toMatchObject({ layoutWidth: 480, layoutHeight: 900, compact: true })
    resize(900, 480)
    expect(get(viewportStore)).toMatchObject({ layoutWidth: 900, layoutHeight: 480, compact: true })
  })

  it.each(['input', 'textarea', 'contenteditable'])(
    'stabilizes layout during %s editing and remeasures rotation',
    (tag) => {
      touch = true
      resize(900, 700)
      dispose = observeViewport(window)
      const editor = document.createElement(tag === 'contenteditable' ? 'div' : tag)
      if (tag === 'contenteditable') {
        editor.setAttribute('contenteditable', 'true')
        editor.tabIndex = 0
      }
      document.body.append(editor)
      editor.focus()
      resize(900, 350)
      setVisible(350)
      expect(get(viewportStore)).toMatchObject({ layoutHeight: 700, visibleHeight: 350, compact: false })
      editor.blur()
      resize(900, 400)
      expect(get(viewportStore)).toMatchObject({ layoutHeight: 700, compact: false })
      resize(900, 700)
      resize(900, 480)
      expect(get(viewportStore)).toMatchObject({ layoutHeight: 480, compact: true })
      editor.focus()
      resize(700, 900)
      expect(get(viewportStore)).toMatchObject({ layoutWidth: 700, layoutHeight: 900, compact: false })
    }
  )

  it('does not mistake non-text inputs or desktop resizing for a keyboard', () => {
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    document.body.append(checkbox)
    checkbox.focus()
    dispose = observeViewport(window)
    resize(900, 400)
    expect(get(viewportStore).layoutHeight).toBe(400)
    checkbox.blur()
    resize(900, 600)
    resize(900, 450)
    expect(get(viewportStore).layoutHeight).toBe(450)
  })

  it.each(['input', 'textarea', 'contenteditable'])(
    'tracks desktop height changes while %s is focused and after blur',
    (tag) => {
      resize(900, 800)
      dispose = observeViewport(window)
      const editor = document.createElement(tag === 'contenteditable' ? 'div' : tag)
      if (tag === 'contenteditable') {
        editor.setAttribute('contenteditable', 'true')
        editor.tabIndex = 0
      }
      document.body.append(editor)
      editor.focus()
      resize(900, 400)
      expect(get(viewportStore)).toMatchObject({ layoutWidth: 900, layoutHeight: 400, compact: false })
      editor.blur()
      resize(900, 500)
      expect(get(viewportStore).layoutHeight).toBe(500)
      resize(900, 300)
      expect(get(viewportStore).layoutHeight).toBe(300)
    }
  )

  it('tracks focused desktop resizing without VisualViewport', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: null })
    resize(900, 800)
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(viewportStore)).toMatchObject({ layoutHeight: 400, visibleHeight: 400 })
    editor.blur()
    resize(900, 500)
    expect(get(viewportStore)).toMatchObject({ layoutHeight: 500, visibleHeight: 500 })
  })

  it('releases the keyboard baseline on orientation changes even at the same width', () => {
    touch = true
    resize(900, 800)
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(viewportStore).layoutHeight).toBe(800)
    window.dispatchEvent(new Event('orientationchange'))
    expect(get(viewportStore)).toMatchObject({ layoutHeight: 400, compact: true })
    editor.blur()
    resize(900, 350)
    expect(get(viewportStore).layoutHeight).toBe(350)
  })

  it('releases the keyboard baseline when width changes while closing', () => {
    touch = true
    resize(900, 800)
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(viewportStore).layoutHeight).toBe(800)
    editor.blur()
    resize(901, 450)
    expect(get(viewportStore)).toMatchObject({ layoutWidth: 901, layoutHeight: 450, compact: true })
    resize(901, 350)
    expect(get(viewportStore).layoutHeight).toBe(350)
  })

  it('releases a keyboard baseline immediately when touch capability disappears and can enter again', () => {
    touch = true
    resize(900, 800)
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(900, 400)
    expect(get(viewportStore).layoutHeight).toBe(800)
    touch = false
    pointer.dispatchEvent(new Event('change'))
    expect(get(viewportStore)).toMatchObject({ layoutHeight: 400, compact: false })
    resize(900, 350)
    expect(get(viewportStore).layoutHeight).toBe(350)
    editor.blur()
    resize(900, 700)
    touch = true
    pointer.dispatchEvent(new Event('change'))
    editor.focus()
    resize(900, 300)
    expect(get(viewportStore).layoutHeight).toBe(700)
  })

  it('recognizes touch points without a coarse pointer', () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 1 })
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(681, 300)
    expect(get(viewportStore).layoutHeight).toBe(800)
    editor.blur()
    resize(681, 400)
    expect(get(viewportStore).layoutHeight).toBe(800)
    resize(681, 800)
    resize(681, 500)
    expect(get(viewportStore).layoutHeight).toBe(500)
  })

  it.each(['checkbox', 'readonly', 'none'])('tracks touch height changes with %s focus', (kind) => {
    touch = true
    dispose = observeViewport(window)
    const editor = document.createElement('input')
    editor.type = kind === 'checkbox' ? 'checkbox' : 'text'
    editor.readOnly = kind === 'readonly'
    document.body.append(editor)
    if (kind !== 'none') editor.focus()
    resize(681, 300)
    expect(get(viewportStore).layoutHeight).toBe(300)
  })

  it('falls back to innerHeight without VisualViewport and retains the keyboard baseline', () => {
    touch = true
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: null })
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(681, 300)
    expect(get(viewportStore)).toEqual({
      layoutWidth: 681,
      layoutHeight: 800,
      visibleHeight: 300,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
      compact: false
    })
  })

  it('removes every listener on dispose, including repeated disposal', () => {
    const addWindow = jest.spyOn(window, 'addEventListener')
    const removeWindow = jest.spyOn(window, 'removeEventListener')
    const addVisual = jest.spyOn(visual, 'addEventListener')
    const removeVisual = jest.spyOn(visual, 'removeEventListener')
    const addPointer = jest.spyOn(pointer, 'addEventListener')
    const removePointer = jest.spyOn(pointer, 'removeEventListener')
    dispose = observeViewport(window)
    const state = get(viewportStore)
    dispose()
    dispose()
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
    expect(get(viewportStore)).toBe(state)
  })

  it('keeps observation until the last consumer disposes', () => {
    dispose = observeViewport(window)
    const otherDispose = observeViewport(window)
    otherDispose()
    resize(680, 800)
    expect(get(viewportStore)).toMatchObject({ layoutWidth: 680, compact: true })
    dispose()
    resize(900, 800)
    expect(get(viewportStore).layoutWidth).toBe(680)
  })

  it('starts with current geometry after disposing an observer with an active keyboard baseline', () => {
    touch = true
    dispose = observeViewport(window)
    const editor = document.createElement('textarea')
    document.body.append(editor)
    editor.focus()
    resize(681, 300)
    setVisible(300)
    expect(get(viewportStore).layoutHeight).toBe(800)
    dispose()
    dispose = observeViewport(window)
    expect(get(viewportStore)).toMatchObject({ layoutHeight: 300, visibleHeight: 300 })
  })
})
