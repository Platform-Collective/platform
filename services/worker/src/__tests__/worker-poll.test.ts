// SPDX-License-Identifier: EPL-2.0

import { type WorkspaceUuid } from '@hcengineering/core'

import { SendTimeEvent } from '../activities'
import config from '../config'
import { TimeMachineDB, type DelayedEventRecord } from '../db'
import { runWorker } from '../worker'

jest.mock('@hcengineering/kafka', () => ({ getPlatformQueue: () => ({ createConsumer: jest.fn() }) }))
jest.mock('../activities', () => ({ SendTimeEvent: jest.fn() }))

const workspace = '00000000-0000-4000-8000-000000000001' as WorkspaceUuid
const fullBatch: DelayedEventRecord[] = Array.from({ length: 100 }, (_, index) => ({
  id: `event-${index}`,
  workspace,
  target_date: 0,
  topic: 'test',
  data: {}
}))

afterEach(() => {
  jest.restoreAllMocks()
  jest.resetAllMocks()
  jest.useRealTimers()
})

it('drains a full batch before the idle poll interval', async () => {
  jest.useFakeTimers()
  const getExpiredEvents = jest.fn().mockResolvedValueOnce(fullBatch).mockResolvedValue([])
  const deleteEvents = jest.fn().mockResolvedValue(undefined)
  jest.spyOn(TimeMachineDB, 'init').mockResolvedValue({ getExpiredEvents, deleteEvents } as unknown as TimeMachineDB)

  await runWorker()
  await jest.advanceTimersByTimeAsync(10)

  expect(deleteEvents).toHaveBeenCalledWith(fullBatch)
  expect(getExpiredEvents).toHaveBeenCalledTimes(2)
  await jest.advanceTimersByTimeAsync(config.PollInterval)
  expect(getExpiredEvents).toHaveBeenCalledTimes(3)
})

it('waits for the regular interval when relaying a full batch fails', async () => {
  jest.useFakeTimers()
  const getExpiredEvents = jest.fn().mockResolvedValueOnce(fullBatch).mockResolvedValue([])
  const deleteEvents = jest.fn().mockResolvedValue(undefined)
  jest.spyOn(TimeMachineDB, 'init').mockResolvedValue({ getExpiredEvents, deleteEvents } as unknown as TimeMachineDB)
  jest.mocked(SendTimeEvent).mockRejectedValueOnce(new Error('relay failed'))

  await runWorker()
  await jest.advanceTimersByTimeAsync(10)

  expect(deleteEvents).not.toHaveBeenCalled()
  expect(getExpiredEvents).toHaveBeenCalledTimes(1)
  await jest.advanceTimersByTimeAsync(config.PollInterval)
  expect(getExpiredEvents).toHaveBeenCalledTimes(2)
})
