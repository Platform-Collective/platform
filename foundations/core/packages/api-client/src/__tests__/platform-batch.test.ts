// SPDX-License-Identifier: EPL-2.0

const mockGetResource = jest.fn()

jest.mock('@hcengineering/account-client', () => ({
  getClient: () => ({
    getSocialIds: async () => [{ _id: 'person-id' }],
    selectWorkspace: async () => ({ account: 'account-id', role: 'User', workspace: 'workspace-id' })
  })
}))

jest.mock('@hcengineering/client', () => ({
  __esModule: true,
  default: { function: { GetClient: 'GetClient' } },
  clientId: 'client-id'
}))

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  addLocation: jest.fn(),
  getResource: mockGetResource
}))

jest.mock('../config', () => ({
  loadServerConfig: async () => ({
    ACCOUNTS_URL: 'https://accounts.example.test',
    COLLABORATOR_URL: 'https://collaborator.example.test'
  })
}))

jest.mock('../utils', () => ({
  getWorkspaceToken: async () => ({ endpoint: 'wss://endpoint.example.test', token: 'workspace-token' })
}))

import type { ClientFactoryOptions } from '@hcengineering/client'
import { BATCH_LIMITS, ClientConnectEvent } from '@hcengineering/core'

import { batchBuilder } from '../batch'
import { connect } from '../client'

it('sends a platform batch to the transactor and probes again after reconnect', async () => {
  let socketOptions: ClientFactoryOptions | undefined
  mockGetResource.mockResolvedValue(async (_token: string, _endpoint: string, options: ClientFactoryOptions) => {
    socketOptions = options
    return { close: async () => {} }
  })
  const platformClient = await connect('https://api.example.test', { token: 'token', workspace: 'workspace' })
  const input = batchBuilder()
    .step('read', 'core.findOne', { class: 'class:test.Doc', where: { _id: 'id' }, select: ['_id'] })
    .build()

  const capability = {
    pong: true,
    batch: {
      version: 1,
      limits: BATCH_LIMITS,
      operations: [{ name: 'core.findOne', modes: ['bestEffort'], classProfile: 'scalarProjection' }]
    }
  }
  const result = { outcome: 'completed', results: [{ id: 'read', index: 0, state: 'ok', value: { doc: null } }] }
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    return new Response(JSON.stringify(init?.method === 'GET' ? capability : result))
  })
  try {
    await platformClient.batch(input)
    await platformClient.batch(input)
    if (socketOptions?.onConnect === undefined) throw new Error('Expected a connection lifecycle handler')
    await socketOptions.onConnect(ClientConnectEvent.Refresh, undefined, undefined)
    await platformClient.batch(input)
    await platformClient.close()
    await expect(platformClient.batch(input)).rejects.toMatchObject({ kind: 'aborted' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://endpoint.example.test/api/v1/ping/workspace-id',
      'https://endpoint.example.test/api/v1/batch/workspace-id',
      'https://endpoint.example.test/api/v1/batch/workspace-id',
      'https://endpoint.example.test/api/v1/ping/workspace-id',
      'https://endpoint.example.test/api/v1/batch/workspace-id'
    ])
  } finally {
    fetchMock.mockRestore()
  }
})
