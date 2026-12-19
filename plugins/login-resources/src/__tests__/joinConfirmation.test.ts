// SPDX-License-Identifier: EPL-2.0

import type { WorkspaceLoginInfo } from '@hcengineering/account-client'
import { getMetadata, setMetadata } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import { navigate } from '@hcengineering/ui'
import { logIn } from '@hcengineering/workbench'

import { logInOrConfirm } from '../utils'

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: {
    metadata: {
      Token: 'presentation:metadata:Token',
      WorkspaceUuid: 'presentation:metadata:WorkspaceUuid',
      WorkspaceDataId: 'presentation:metadata:WorkspaceDataId'
    }
  }
}))

jest.mock('@hcengineering/ui', () => ({
  getCurrentLocation: jest.fn(() => ({
    path: ['login', 'join'],
    query: { inviteId: 'invite-1', workspace: 'acme' }
  })),
  navigate: jest.fn(),
  setMetadataLocalStorage: jest.fn()
}))

jest.mock('@hcengineering/workbench', () => ({
  logIn: jest.fn().mockResolvedValue(undefined),
  workbenchId: 'workbench'
}))

jest.mock('../plugin', () => ({
  __esModule: true,
  default: { metadata: {} }
}))

describe('logInOrConfirm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    setMetadata(presentation.metadata.Token, null)
  })

  it('opens the confirmation page without logging in when there is no token', async () => {
    const result = { account: 'acc-uuid', token: undefined } as unknown as WorkspaceLoginInfo

    expect(await logInOrConfirm(result)).toBe(false)

    expect(logIn).not.toHaveBeenCalled()
    expect(getMetadata(presentation.metadata.Token)).toBeNull()
    expect(navigate).toHaveBeenCalledTimes(1)
    expect((navigate as jest.Mock).mock.calls[0][0]).toEqual({
      path: ['login', 'confirmationSend'],
      query: { inviteId: 'invite-1', workspace: 'acme' }
    })
  })

  it('logs in and stores the login info when there is a token', async () => {
    const result = {
      account: 'acc-uuid',
      token: 'token',
      workspace: 'ws-uuid',
      workspaceUrl: 'acme'
    } as unknown as WorkspaceLoginInfo

    expect(await logInOrConfirm(result)).toBe(true)

    expect(logIn).toHaveBeenCalledWith(result)
    expect(getMetadata(presentation.metadata.Token)).toBe('token')
    expect(navigate).not.toHaveBeenCalled()
  })
})
