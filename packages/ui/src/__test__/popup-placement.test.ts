// SPDX-License-Identifier: EPL-2.0
import { fitPopupPositionedElement } from '../popups'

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
  function setPage (width: number, height: number): void {
    Object.defineProperty(document.body, 'clientWidth', { value: width, configurable: true })
    Object.defineProperty(document.body, 'clientHeight', { value: height, configurable: true })
  }

  beforeEach(() => {
    document.body.innerHTML = '<div id="ui-root"></div>'
    setPage(390, 844)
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
    const item = { left: 10, top: 520, width: 100, height: 30 }
    expect(place(item, list, 'submenu')).toMatchObject({ top: '516px', bottom: '', direction: 'bottom|right' })
    setInsets(47, 0, 34, 0)
    expect(place(item, list, 'submenu')).toMatchObject({ top: '', bottom: '290px', direction: 'top|right' })
  })

  it('opens a tall submenu upwards when it fits there', () => {
    setInsets(47, 0, 34, 0)
    // It reaches from 54 to 534.
    expect(place({ left: 10, top: 500, width: 100, height: 30 }, { width: 200, height: 480 }, 'submenu')).toMatchObject(
      {
        top: '',
        bottom: '310px',
        direction: 'top|right'
      }
    )
  })

  it('moves a submenu into the safe area when it fits on neither side', () => {
    setPage(844, 390)
    setInsets(0, 47, 21, 47)
    const item = { left: 60, top: 90, width: 100, height: 30 }
    // The safe area ends at 369.
    expect(place(item, { width: 200, height: 300 }, 'submenu')).toMatchObject({ top: '69px', bottom: '' })
    expect(place(item, { width: 200, height: 500 }, 'submenu')).toMatchObject({ top: '0px', bottom: '' })
  })
})
