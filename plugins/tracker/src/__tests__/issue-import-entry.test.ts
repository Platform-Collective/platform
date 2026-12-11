// SPDX-License-Identifier: EPL-2.0

import * as tracker from '../index'

it('exposes issue import draft validation to Tracker clients', () => {
  expect(tracker).toHaveProperty('reviewIssueImport', expect.any(Function))
})
