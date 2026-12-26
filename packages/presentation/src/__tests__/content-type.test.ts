// SPDX-License-Identifier: EPL-2.0

import { getContentType } from '../file'

jest.mock('../filetypes', () => ({}))

test.each([
  ['message.msg', '', 'application/vnd.ms-outlook'],
  ['Message.MSG', 'application/octet-stream', 'application/vnd.ms-outlook'],
  ['template.oft', '', 'application/vnd.ms-outlook'],
  ['message.msg', 'text/plain', 'text/plain'],
  ['msg', '', 'application/vnd.ms-outlook'],
  ['message.bin', '', '']
])('resolves %s with browser type "%s" to "%s"', (name, type, expected) => {
  expect(getContentType(name, type)).toBe(expected)
})
