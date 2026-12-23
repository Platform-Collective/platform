// SPDX-License-Identifier: EPL-2.0

import { RestHttpError } from '@hcengineering/api-client'
import { type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import { type ProcessMessage } from '@hcengineering/server-process'

import { messageHandler } from './main'
import { getClient, releaseClient } from './utils'

jest.mock('./config', () => ({
  default: {
    QueueRegion: '',
    CollaboratorURL: ''
  }
}))

jest.mock('./collaborator', () => ({
  createCollaboratorClient: jest.fn()
}))

jest.mock('./utils', () => ({
  SERVICE_NAME: 'process-service-test',
  getClient: jest.fn(),
  releaseClient: jest.fn()
}))

describe('process message retry', () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it('rethrows an unknown write outcome and allows the queue message to be retried', async () => {
    const error = new RestHttpError(500)
    error.outcomeUnknown = true
    const findOne = jest.fn().mockRejectedValue(error)
    ;(getClient as jest.Mock).mockResolvedValue({ findOne })
    ;(releaseClient as jest.Mock).mockResolvedValue(undefined)
    const ctx = { info: jest.fn(), error: jest.fn() } as unknown as MeasureContext
    const record = {
      _id: 'process-message',
      account: 'caller',
      event: [],
      execution: 'execution',
      context: {}
    } as unknown as ProcessMessage
    const workspace = 'workspace' as WorkspaceUuid

    await expect(messageHandler(record, workspace, ctx)).rejects.toBe(error)
    await expect(messageHandler(record, workspace, ctx)).rejects.toBe(error)

    expect(findOne).toHaveBeenCalledTimes(2)
    expect(releaseClient).toHaveBeenCalledTimes(2)
  })
})
