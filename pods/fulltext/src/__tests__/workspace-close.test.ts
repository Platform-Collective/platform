// SPDX-License-Identifier: EPL-2.0

import { type FullTextAdapter, type Pipeline } from '@hcengineering/server-core'
import { type FullTextIndexPipeline } from '@hcengineering/server-indexer'

import { WorkspaceIndexer } from '../workspace'

jest.mock('franc-min', () => ({ franc: () => 'en' }), { virtual: true })

function createIndexer (): {
  indexer: WorkspaceIndexer
  cancel: jest.Mock
  closeCommunication: jest.Mock
  closePipeline: jest.Mock
} {
  const cancel = jest.fn()
  const closeCommunication = jest.fn().mockResolvedValue(undefined)
  const closePipeline = jest.fn().mockResolvedValue(undefined)
  const indexer = new WorkspaceIndexer({} as FullTextAdapter)
  indexer.fulltext = { cancel, communicationApi: { close: closeCommunication } } as unknown as FullTextIndexPipeline
  indexer.pipeline = { close: closePipeline } as unknown as Pipeline
  return { indexer, cancel, closeCommunication, closePipeline }
}

it('closes the Communication API once when the workspace indexer shuts down', async () => {
  const { indexer, cancel, closeCommunication, closePipeline } = createIndexer()

  await expect(Promise.all([indexer.close(), indexer.close()])).resolves.toEqual([true, true])

  expect(closeCommunication).toHaveBeenCalledTimes(1)
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(closePipeline).toHaveBeenCalledTimes(1)
})

it('still closes the pipeline when the Communication API close fails', async () => {
  const { indexer, closeCommunication, closePipeline } = createIndexer()
  closeCommunication.mockRejectedValueOnce(new Error('close failed'))
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(indexer.close()).resolves.toBe(true)

    expect(closeCommunication).toHaveBeenCalledTimes(1)
    expect(closePipeline).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalled()
  } finally {
    log.mockRestore()
  }
})

it('finishes deferred cleanup when the active operation rejects', async () => {
  const { indexer, closeCommunication, closePipeline } = createIndexer()
  const failure = new Error('operation failed')

  const operation = indexer.doOperation(async () => {
    expect(await indexer.close()).toBe(false)
    throw failure
  })

  await expect(operation).rejects.toBe(failure)
  expect(closeCommunication).toHaveBeenCalledTimes(1)
  expect(closePipeline).toHaveBeenCalledTimes(1)
})
