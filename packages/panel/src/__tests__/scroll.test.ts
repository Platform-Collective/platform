// SPDX-License-Identifier: EPL-2.0

import { createScrollHeightCheck, type ScrollContent, type ScrollHeightCheck } from '../scroll'

describe('panel scroll height check', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  function setup (): { content: ScrollContent, check: ScrollHeightCheck } {
    const content: ScrollContent = { scrollHeight: 100, scrollTop: 0 }
    const check = createScrollHeightCheck(
      () => content,
      (element) => {
        element.scrollTop = 120
      }
    )
    return { content, check }
  }

  it('does not restore the position after user input during a height change', () => {
    const { content, check } = setup()

    check.start()
    jest.advanceTimersByTime(50)
    content.scrollHeight = 140
    jest.advanceTimersByTime(50)
    check.cancel()
    jest.advanceTimersByTime(700)

    expect(content.scrollTop).toBe(0)
  })

  it('restores the position after the height stabilizes without user input', () => {
    const { content, check } = setup()

    check.start()
    jest.advanceTimersByTime(700)

    expect(content.scrollTop).toBe(120)
  })
})
