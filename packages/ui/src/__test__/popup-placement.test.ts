// SPDX-License-Identifier: EPL-2.0
import { fitPopupPositionedElement } from '../popups'

const page = { width: 390, height: 844 }

interface Box {
  left: number
  top: number
  width: number
  height: number
}

function rect ({ left, top, width, height }: Box): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height } as unknown as DOMRect
}

function place (anchor: Box, popup: { width: number, height: number }, kind?: 'submenu'): Record<string, any> {
  const element = document.createElement('div')
  element.getBoundingClientRect = () => rect({ left: 0, top: 0, ...popup })
  const alignment = { getBoundingClientRect: () => rect(anchor), kind }
  const { props, direction } = fitPopupPositionedElement(element, alignment, {})
  return { left: props.left, right: props.right, top: props.top, bottom: props.bottom, direction }
}

describe('placement of anchored popups', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="ui-root"></div>'
    Object.defineProperty(document.body, 'clientWidth', { value: page.width, configurable: true })
    Object.defineProperty(document.body, 'clientHeight', { value: page.height, configurable: true })
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  function setInsets (top: number, right: number, bottom: number, left: number): void {
    const root = document.getElementById('ui-root') as HTMLElement
    root.style.padding = `${top}px ${right}px ${bottom}px ${left}px`
  }

  const anchor = { left: 20, top: 480, width: 100, height: 30 }
  const list = { width: 200, height: 300 }

  it('opens a list below its anchor without unsafe edges', () => {
    expect(place(anchor, list)).toEqual({
      left: '20px',
      right: '',
      top: '526px',
      bottom: '',
      direction: 'bottom|right'
    })
  })

  it('opens above the anchor when the last rows would be under the home indicator', () => {
    setInsets(47, 0, 34, 0)
    // 526 + 300 fits into the page, but not above the lower 34 pixels.
    expect(place(anchor, list)).toEqual({ left: '20px', right: '', top: '', bottom: '380px', direction: 'top|right' })
  })

  it('keeps the fallback position inside the unsafe edges', () => {
    const tall = { width: 380, height: 700 }
    expect(place(anchor, tall)).toMatchObject({ top: '16px', bottom: '16px', left: '16px' })
    setInsets(47, 5, 34, 6)
    expect(place(anchor, tall)).toMatchObject({ top: '63px', bottom: '50px', left: '22px' })
  })

  it('fits the width between the unsafe edges', () => {
    const right = { left: 180, top: 100, width: 60, height: 30 }
    expect(place(right, { width: 180, height: 100 })).toMatchObject({ left: '180px', right: '' })
    setInsets(0, 47, 0, 47)
    expect(place(right, { width: 180, height: 100 })).toMatchObject({ left: '63px', right: '' })
    expect(place(right, { width: 170, height: 100 })).toMatchObject({ left: '', right: '150px' })
  })

  it('opens a submenu upwards when it would reach the lower edge', () => {
    const item = { left: 10, top: 500, width: 100, height: 30 }
    expect(place(item, list, 'submenu')).toMatchObject({ top: '496px', bottom: '', direction: 'bottom|right' })
    setInsets(47, 0, 34, 0)
    expect(place(item, list, 'submenu')).toMatchObject({ top: '', bottom: '310px', direction: 'top|right' })
  })
})
