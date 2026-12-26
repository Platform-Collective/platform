// SPDX-License-Identifier: EPL-2.0
import { getSafeInsets } from '@hcengineering/ui'
import { getSuggestionStyle } from './suggestion-placement'

jest.mock('@hcengineering/ui', () => ({ getSafeInsets: jest.fn() }))

const coordinates = { x: 8, y: 4, top: 4, right: 9, bottom: 16, left: 8, width: 1, height: 12 }
const rect: ClientRect = { ...coordinates, toJSON: () => coordinates }

describe('getSuggestionStyle', () => {
  it('keeps the existing caret placement without safe-area insets', () => {
    jest.mocked(getSafeInsets).mockReturnValue({ top: 0, right: 0, bottom: 0, left: 0 })

    expect(getSuggestionStyle(rect, 393, 852, 300, 240)).toBe('top: calc(16px + .75rem); max-height: 240px; left: 8px;')
  })

  it('clamps a caret near the top and left edges and limits the suggestion width', () => {
    jest.mocked(getSafeInsets).mockReturnValue({ top: 20, right: 59, bottom: 21, left: 59 })

    expect(getSuggestionStyle(rect, 393, 200, 300, 240)).toBe(
      'position: fixed; left: 59px; --suggestion-safe-width: 275px; ' +
        'top: max(20px, calc(16px + .75rem)); max-height: 119px;'
    )
  })
})
