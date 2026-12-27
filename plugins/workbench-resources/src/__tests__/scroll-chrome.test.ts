/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import { createScrollChrome } from '../compact-chrome'

function scroller (reverse = false): HTMLElement {
  const element = document.createElement('div')
  if (reverse) element.style.flexDirection = 'column-reverse'
  document.body.appendChild(element)
  return element
}

function scrollTo (element: HTMLElement, top: number): void {
  Object.defineProperty(element, 'scrollTop', { configurable: true, value: top })
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('phone chrome that gives way to scrolling content', () => {
  it('hides after scrolling on past the threshold and returns on scrolling back', () => {
    const changes: boolean[] = []
    const chrome = createScrollChrome({ onChange: (hidden) => changes.push(hidden) })
    const list = scroller()
    for (const top of [0, 60, 70, 80, 100]) {
      scrollTo(list, top)
      chrome.onScroll(list)
    }
    expect(chrome.isHidden()).toBe(true)
    for (const top of [95, 90, 80, 70]) {
      scrollTo(list, top)
      chrome.onScroll(list)
    }
    expect(chrome.isHidden()).toBe(false)
    expect(changes).toEqual([true, false])
  })

  it('ignores small jitter and horizontal scrolling', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const list = scroller()
    for (const top of [200, 210, 205, 215, 210, 210, 210]) {
      scrollTo(list, top)
      chrome.onScroll(list)
    }
    expect(chrome.isHidden()).toBe(false)
  })

  it('always shows the chrome near the start of a list', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const list = scroller()
    for (const top of [100, 200, 300]) {
      scrollTo(list, top)
      chrome.onScroll(list)
    }
    expect(chrome.isHidden()).toBe(true)
    scrollTo(list, 20)
    chrome.onScroll(list)
    expect(chrome.isHidden()).toBe(false)
  })

  it('follows the finger in a bottom-anchored chat as well', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const chat = scroller(true)
    for (const top of [-400, -350, -300]) {
      scrollTo(chat, top)
      chrome.onScroll(chat)
    }
    expect(chrome.isHidden()).toBe(true)
    for (const top of [-330, -380]) {
      scrollTo(chat, top)
      chrome.onScroll(chat)
    }
    expect(chrome.isHidden()).toBe(false)
  })

  it('restores on reverse intent at the clamped upper limit of a bottom-anchored chat', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const chat = scroller(true)
    Object.defineProperties(chat, {
      clientHeight: { value: 400 },
      scrollHeight: { configurable: true, value: 640 }
    })
    scrollTo(chat, -240)
    chrome.onScroll(chat, 1)
    scrollTo(chat, -140)
    chrome.onScroll(chat, 1)
    expect(chrome.isHidden()).toBe(true)

    Object.defineProperty(chat, 'scrollHeight', { configurable: true, value: 500 })
    scrollTo(chat, -100)
    chrome.onScroll(chat, 0)
    expect(chrome.isHidden()).toBe(true)

    chrome.onReverseIntent(chat)
    expect(chrome.isHidden()).toBe(false)
  })

  it('restores when reverse travel reaches the chat upper limit below the threshold', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const chat = scroller(true)
    Object.defineProperties(chat, {
      clientHeight: { value: 400 },
      scrollHeight: { configurable: true, value: 600 }
    })
    scrollTo(chat, -200)
    chrome.onScroll(chat, 1)
    scrollTo(chat, -110)
    chrome.onScroll(chat, 1)
    expect(chrome.isHidden()).toBe(true)

    Object.defineProperty(chat, 'scrollHeight', { configurable: true, value: 500 })
    scrollTo(chat, -100)
    chrome.onScroll(chat, 1)
    expect(chrome.isHidden()).toBe(true)
    scrollTo(chat, -90)
    chrome.onScroll(chat, 1)
    chrome.onReverseIntent(chat)
    expect(chrome.isHidden()).toBe(true)

    scrollTo(chat, -99)
    chrome.onScroll(chat, -1)
    expect(chrome.isHidden()).toBe(true)
    scrollTo(chat, -100)
    chrome.onScroll(chat, -1)
    expect(chrome.isHidden()).toBe(false)
  })

  it('keeps the chrome hidden at the end, through extension and a clamp, until the scroll reverses', () => {
    const changes: boolean[] = []
    const chrome = createScrollChrome({ onChange: (hidden) => changes.push(hidden) })
    const list = scroller()
    const onScroll: (target: Element, direction?: -1 | 1) => void = chrome.onScroll

    function scroll (top: number, height: number, direction: -1 | 1): void {
      Object.defineProperties(list, {
        scrollHeight: { configurable: true, value: height },
        clientHeight: { configurable: true, value: 400 }
      })
      scrollTo(list, top)
      onScroll(list, direction)
    }

    scroll(900, 1360, 1)
    scroll(960, 1360, 1)
    expect(chrome.isHidden()).toBe(true)

    scroll(960, 1600, 1)
    scroll(1200, 1600, 1)
    expect(changes).toEqual([true])

    scroll(860, 1260, 1)
    expect(chrome.isHidden()).toBe(true)
    expect(changes).toEqual([true])

    scroll(820, 1260, -1)
    expect(chrome.isHidden()).toBe(false)
    expect(changes).toEqual([true, false])
  })

  it('tracks passive position changes so the first reverse gesture uses the current position', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const list = scroller()
    scrollTo(list, 900)
    chrome.onScroll(list, 1)
    scrollTo(list, 960)
    chrome.onScroll(list, 1)
    expect(chrome.isHidden()).toBe(true)

    scrollTo(list, 1200)
    chrome.onScroll(list, 0)
    expect(chrome.isHidden()).toBe(true)

    scrollTo(list, 1100)
    chrome.onScroll(list, -1)
    expect(chrome.isHidden()).toBe(false)
  })

  it('restores on reverse intent when contraction leaves nothing to scroll', () => {
    const chrome = createScrollChrome({ onChange: () => {} })
    const list = scroller()
    scrollTo(list, 100)
    chrome.onScroll(list, 1)
    scrollTo(list, 200)
    chrome.onScroll(list, 1)
    expect(chrome.isHidden()).toBe(true)

    scrollTo(list, 0)
    chrome.onScroll(list, 1)
    expect(chrome.isHidden()).toBe(true)

    chrome.onScroll(scroller(), 0)
    chrome.onReverseIntent(list)
    expect(chrome.isHidden()).toBe(false)
  })

  it('shows the chrome again after navigation', () => {
    const changes: boolean[] = []
    const chrome = createScrollChrome({ onChange: (hidden) => changes.push(hidden) })
    const list = scroller()
    for (const top of [100, 200]) {
      scrollTo(list, top)
      chrome.onScroll(list)
    }
    chrome.reset()
    expect(chrome.isHidden()).toBe(false)
    expect(changes).toEqual([true, false])
  })
})
