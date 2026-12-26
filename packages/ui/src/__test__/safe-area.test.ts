// SPDX-License-Identifier: EPL-2.0
import { fitSafeArea, safeArea } from '../safe-area'

const { top, right, bottom, left } = safeArea

describe('safe area of fixed elements', () => {
  it('leaves elements unchanged that follow a box inside the safe area', () => {
    const props = { height: '40px', maxHeight: '100vh', maxWidth: '50%' }
    const anchor = { getBoundingClientRect: () => ({}) as unknown as DOMRect }
    for (const element of [anchor, 'content', 'movable'] as const) {
      expect(fitSafeArea(element, true, props)).toEqual(props)
    }
  })

  it('moves edge placements inwards and limits their size', () => {
    expect(fitSafeArea('full', false, { height: '100vh', maxHeight: '', maxWidth: 'calc(100vw - 1rem)' })).toEqual({
      margin: `${top} ${right} ${bottom} ${left}`,
      height: `calc(100vh - ${top} - ${bottom})`,
      maxHeight: '',
      maxWidth: `calc(calc(100vw - 1rem) - ${left} - ${right})`
    })
  })

  it('does not add the top edge twice below a content panel', () => {
    expect(fitSafeArea('full', true, {}).margin).toBe(`0px ${right} ${bottom} ${left}`)
    expect(fitSafeArea('float', true, {}).margin).toBe(`${top} ${right} ${bottom} ${left}`)
  })

  it('centers dialogs between the safe edges', () => {
    expect(fitSafeArea(undefined, true, {}).margin).toBe(
      `calc((${top} - ${bottom}) / 2) ${right} ${bottom} calc((${left} - ${right}) / 2)`
    )
  })
})
