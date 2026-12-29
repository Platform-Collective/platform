/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus } from '@hcengineering/action-request'
import tracker, { type Issue } from '@hcengineering/tracker'
import { tick } from 'svelte'

import Control from './PopupControl.svelte'
import Frame from './PopupFrame.svelte'
import LabelStub from './LabelStub.svelte'
import ActionRequestsPopup from '../components/ActionRequestsPopup.svelte'

const mockRequest = {
  _id: 'request',
  requester: 'requester',
  assignee: 'assignee',
  status: ActionRequestStatus.Completed,
  resolvedOn: 1
}
let mockMembers: string[] = []

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({ update: jest.fn() }),
  pluginConfigurationStore: jest.requireActual('svelte/store').writable({ configuration: new Map() }),
  createQuery: () => ({
    query: (_class: string, _query: unknown, onResult: (result: unknown[]) => void) => {
      onResult(_class === tracker.class.Project ? [{ _id: 'project', members: mockMembers }] : [mockRequest])
    },
    unsubscribe: () => {}
  })
}))
jest.mock('@hcengineering/contact-resources', () => ({
  PersonRefPresenter: Frame,
  employeeByIdStore: jest
    .requireActual('svelte/store')
    .writable(new Map([['assignee', { _id: 'assignee', personUuid: 'assignee-account' }]]))
}))
jest.mock('../errors', () => ({ showActionRequestError: jest.fn() }))
jest.mock('../request-navigation', () => ({}))
jest.mock('../utils', () => ({ getCurrentPersonRef: async () => 'requester' }))
jest.mock('@hcengineering/ui', () => ({
  Modal: Frame,
  Button: Control,
  DatePresenter: Frame,
  Icon: Frame,
  Label: LabelStub,
  deviceOptionsStore: jest.requireActual('svelte/store').writable({ isMobile: false })
}))

async function render (members: string[]): Promise<string> {
  mockMembers = members
  const target = document.createElement('div')
  const issue = { _id: 'issue', space: 'project' } as unknown as Issue
  const popup = new ActionRequestsPopup({ target, props: { issue } })
  try {
    for (let i = 0; i < 10; i++) await tick()
    return target.innerHTML
  } finally {
    popup.$destroy()
  }
}

describe('reopening a closed request', () => {
  it('is offered while the recipient is a project member', async () => {
    const html = await render(['assignee-account'])
    expect(html).toContain(actionRequest.string.Reopen)
    expect(html).not.toContain(actionRequest.string.NoAccess)
  })

  it('is replaced by the reason once the recipient has left the project', async () => {
    const html = await render(['requester-account'])
    expect(html).not.toContain(actionRequest.string.Reopen)
    expect(html).toContain(actionRequest.string.NoAccess)
  })
})
