// SPDX-License-Identifier: EPL-2.0

import { loadMetadata } from '@hcengineering/platform'
import actionRequest from '@hcengineering/action-request'

const icons = require('../assets/icons.svg') as string
loadMetadata(actionRequest.icon, {
  ActionRequests: `${icons}#action-requests`
})
