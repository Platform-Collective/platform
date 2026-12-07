// SPDX-License-Identifier: EPL-2.0

import { MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import { type FullTextAdapter, type Pipeline } from '@hcengineering/server-core'
import { type FullTextIndexPipeline } from '@hcengineering/server-indexer'

import { WorkspaceManager } from '../manager'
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
  const indexer = new WorkspaceIndexer(Object.create(null) as FullTextAdapter)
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

it.each([false, true])('detaches a retiring indexer before accepting new work (pending=%s)', async (pending) => {
  const { indexer, closeCommunication } = createIndexer()
  const manager = Object.create(WorkspaceManager.prototype) as WorkspaceManager
  manager.restoring = new Set()
  manager.indexers = new Map()
  const workspace = 'workspace' as WorkspaceUuid
  const ctx = new MeasureMetricsContext('indexer-close', {})
  let releaseClose: () => void = () => {}
  closeCommunication.mockReturnValue(
    new Promise<void>((resolve) => {
      releaseClose = resolve
    })
  )
  const entry = pending ? Promise.resolve(indexer) : indexer
  manager.indexers.set(workspace, entry)

  const operation = jest.fn(async () => {})
  const waitingWork = pending ? manager.withIndexer(ctx, workspace, undefined, false, operation) : undefined
  const closing = manager.closeWorkspace(workspace)
  const accepted = await manager.withIndexer(ctx, workspace, undefined, false, operation)

  releaseClose()
  await closing
  expect(accepted).toBe(false)
  if (waitingWork !== undefined) await expect(waitingWork).resolves.toBe(false)
  expect(operation).not.toHaveBeenCalled()
  expect(closeCommunication).toHaveBeenCalledTimes(1)
  expect(manager.indexers.has(workspace)).toBe(false)
})

it('rechecks restore state when a pending indexer is retired', async () => {
  const { indexer } = createIndexer()
  const replacement = createIndexer().indexer
  const manager = Object.create(WorkspaceManager.prototype) as WorkspaceManager
  manager.restoring = new Set()
  manager.indexers = new Map()
  const workspace = 'workspace' as WorkspaceUuid
  const ctx = new MeasureMetricsContext('indexer-restore', {})
  const operation = jest.fn(async () => {})
  manager.indexers.set(workspace, Promise.resolve(indexer))

  jest.useFakeTimers()
  try {
    const waiting = manager.withIndexer(ctx, workspace, undefined, true, operation)
    manager.restoring.add(workspace)
    const closing = manager.closeWorkspace(workspace)
    manager.indexers.set(workspace, replacement)

    await jest.advanceTimersByTimeAsync(0)
    expect(operation).not.toHaveBeenCalled()

    manager.restoring.delete(workspace)
    await jest.advanceTimersByTimeAsync(1000)
    await expect(waiting).resolves.toBe(true)
    expect(operation).toHaveBeenCalledTimes(1)
    expect(operation).toHaveBeenCalledWith(replacement)
    await closing
  } finally {
    jest.useRealTimers()
  }
})
