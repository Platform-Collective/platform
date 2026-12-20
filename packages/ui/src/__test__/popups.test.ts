// SPDX-License-Identifier: EPL-2.0
import { fitPopupElement, fitPopupPositionedElement } from '../popups'
import type { DeviceOptions, PopupAlignment } from '../types'

const device: DeviceOptions = {
  docWidth: 1440,
  docHeight: 900,
  isPortrait: false,
  isMobile: false,
  navigator: { visible: true, float: false, direction: 'vertical' },
  fontSize: 16,
  size: 'xl',
  sizes: { xs: false, sm: false, md: false, lg: false, xl: true, xxl: false },
  minWidth: false,
  twoRows: false,
  firstDayOfWeek: 1
}

function fitMeasuredPopup (
  element: PopupAlignment | undefined,
  width: number,
  height: number
): Record<string, string | number> {
  return fitPopupElement(document.createElement('div'), device, element, undefined, width, height).props
}

describe('fitPopupElement with measured dimensions', () => {
  it.each([
    { width: 320, expected: 'calc(50% - 160px)' },
    { width: 641, expected: 'calc(50% - 320.5px)' }
  ])('centers a top popup with width $width horizontally', ({ width, expected }) => {
    const props = fitMeasuredPopup('top', width, 200)

    expect({ left: props.left, top: props.top }).toEqual({ left: expected, top: '15vh' })
  })

  it.each([
    { width: 320, height: 180, expectedLeft: 'calc(50% - 160px)', expectedTop: 'calc(50% - 90px)' },
    { width: 641, height: 301, expectedLeft: 'calc(50% - 320.5px)', expectedTop: 'calc(50% - 150.5px)' }
  ])(
    'centers a $width × $height center popup horizontally and vertically',
    ({ width, height, expectedLeft, expectedTop }) => {
      const props = fitMeasuredPopup('center', width, height)

      expect({ left: props.left, top: props.top }).toEqual({ left: expectedLeft, top: expectedTop })
    }
  )

  it.each([
    { width: 320, height: 180, expectedLeft: 'calc(50% - 160px)', expectedTop: 'calc(50% - 90px)' },
    { width: 641, height: 301, expectedLeft: 'calc(50% - 320.5px)', expectedTop: 'calc(50% - 150.5px)' }
  ])(
    'centers a $width × $height default popup horizontally and vertically',
    ({ width, height, expectedLeft, expectedTop }) => {
      const props = fitMeasuredPopup(undefined, width, height)

      expect({ left: props.left, top: props.top }).toEqual({ left: expectedLeft, top: expectedTop })
    }
  )

  it('centers a middle popup horizontally', () => {
    expect(fitMeasuredPopup('middle', 641, 301).left).toBe('calc(50% - 320.5px)')
  })
})

describe('fitPopupPositionedElement vertical alignment', () => {
  it('keeps bottom-aligned popups anchored to the triggering element', () => {
    const modal = document.createElement('div')
    jest.spyOn(modal, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ width: 300, height: 100 }))
    const alignment = {
      getBoundingClientRect: () => DOMRect.fromRect({ x: 100, y: 200, width: 50, height: 40 }),
      position: { v: 'bottom', h: 'right' }
    } as const

    const { props } = fitPopupPositionedElement(modal, alignment, {})

    expect({ left: props.left, top: props.top }).toEqual({ left: '154px', top: '140px' })
  })
})
