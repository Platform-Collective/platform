/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { unknownError } from '@hcengineering/platform'
import { getImageSize, isInlineImageType } from '../image'

describe('image decode failures', () => {
  const revokeObjectURL = jest.fn()

  beforeEach(() => {
    URL.createObjectURL = jest.fn(() => 'blob:clipboard-image')
    URL.revokeObjectURL = revokeObjectURL
    jest.spyOn(global, 'Image').mockImplementation(() => {
      const image = document.createElement('img')
      jest.spyOn(image, 'src', 'set').mockImplementation((src) => {
        image.setAttribute('src', src)
        queueMicrotask(() => image.dispatchEvent(new Event('error')))
      })
      return image
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
    revokeObjectURL.mockClear()
  })

  it('rejects with an Error instead of the DOM Event that becomes BadError', async () => {
    const failure: unknown = await getImageSize(new Blob(['clipboard'], { type: 'image/webp' })).catch((err) => err)
    expect(failure).toBeInstanceOf(Error)
    expect(unknownError(failure).code).not.toBe('platform:status:BadError')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:clipboard-image')
  })
})

describe('isInlineImageType', () => {
  it.each([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'IMAGE/PNG',
    'image/svg+xml',
    'image/jpeg; charset=binary',
    'image/svg+xml;charset=utf-8',
    'image/jpg',
    'image/pjpeg',
    'image/x-png',
    'image/x-ms-bmp'
  ])('shows %s inline', (type) => {
    expect(isInlineImageType(type)).toBe(true)
  })

  it.each(['image/heic', 'image/heif', 'image/tiff', 'image/x-canon-cr2', 'image/', '', 'application/pdf'])(
    'keeps %j as an ordinary attachment',
    (type) => {
      expect(isInlineImageType(type)).toBe(false)
    }
  )
})
