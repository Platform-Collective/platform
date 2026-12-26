// SPDX-License-Identifier: EPL-2.0

import { getResource } from '@hcengineering/platform'
import serverActionRequest from '@hcengineering/server-action-request'
import { validateActionRequestCounters, validateActionRequests } from '@hcengineering/server-action-request-resources'
import serverRating, { validateRatings } from '@hcengineering/server-rating'
import { registerServerPlugins } from './serverPlugins'

describe('server plugin resources', () => {
  it('resolves registered validators through their server modules', async () => {
    registerServerPlugins()
    await expect(getResource(serverRating.validator.ValidateRatings)).resolves.toBe(validateRatings)
    await expect(getResource(serverActionRequest.validator.ValidateActionRequests)).resolves.toBe(
      validateActionRequests
    )
    await expect(getResource(serverActionRequest.validator.ValidateActionRequestCounters)).resolves.toBe(
      validateActionRequestCounters
    )
  })
})
