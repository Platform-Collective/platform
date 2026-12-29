// SPDX-License-Identifier: EPL-2.0

import type { Resources } from '@hcengineering/platform'
import ActionRequestPresenter from './components/ActionRequestPresenter.svelte'
import ActionRequestTargetPresenter from './components/ActionRequestTargetPresenter.svelte'
import CreateActionRequestPopup from './components/CreateActionRequestPopup.svelte'
import ActionRequestInput from './components/ActionRequestInput.svelte'
import ActionRequestsPopup from './components/ActionRequestsPopup.svelte'
import IssueActionRequests from './components/IssueActionRequests.svelte'
import ActionRequestsNavigator from './components/ActionRequestsNavigator.svelte'
import WorkspaceActionRequestSettings from './components/WorkspaceActionRequestSettings.svelte'
import { canRequestResponse, requestResponse } from './actions'

export default async (): Promise<Resources> => ({
  component: {
    ActionRequestPresenter,
    ActionRequestTargetPresenter,
    CreateActionRequestPopup,
    ActionRequestInput,
    ActionRequestsPopup,
    IssueActionRequests,
    ActionRequestsNavigator,
    WorkspaceActionRequestSettings
  },
  actionImpl: {
    RequestResponse: requestResponse
  },
  function: {
    CanRequestResponse: canRequestResponse
  }
})
