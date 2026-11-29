// SPDX-License-Identifier: EPL-2.0

import core, { TxFactory, TxProcessor, type Data, type PersonId, type Ref, type Space } from '@hcengineering/core'
import pulse, { type TypingIndicator } from '@hcengineering/pulse'
import type * as Typing from '../typing'

const person = 'email:writer' as PersonId
const reader = 'email:reader' as PersonId
const space = 'test:space' as Ref<Space>
const objectId = 'test:object'

const factory = new TxFactory(core.account.System)
const records = new Map<Ref<TypingIndicator>, TypingIndicator>()
const initialModel = {}
async function lookup (_class: unknown, { _id }: { _id: Ref<TypingIndicator> }): Promise<TypingIndicator | undefined> {
  return records.get(_id)
}
async function lookupPage (_class: unknown, query: { _id: Ref<TypingIndicator> }): Promise<{ docs: TypingIndicator[] }> {
  const record = await lookup(_class, query)
  return { docs: record !== undefined ? [record] : [] }
}
const mockClient = {
  getModel: jest.fn(() => initialModel),
  findOne: jest.fn(lookup),
  findAllPage: jest.fn(lookupPage),
  createDoc: jest.fn(async (_class, space: Ref<Space>, data: Data<TypingIndicator>, id: Ref<TypingIndicator>) => {
    const tx = factory.createTxCreateDoc(pulse.class.TypingIndicator, space, data, id)
    records.set(id, TxProcessor.createDoc2Doc(tx, false))
  }),
  updateDoc: jest.fn(async (_class, _space: Ref<Space>, id: Ref<TypingIndicator>) => {
    const object = records.get(id)
    return object === undefined ? {} : { object }
  }),
  removeDoc: jest.fn(async (_class, _space, id: Ref<TypingIndicator>) => records.delete(id))
}

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => mockClient,
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, receive: (docs: TypingIndicator[]) => void) => {
      receive(Array.from(records.values()))
    },
    unsubscribe: () => {}
  })
}))

async function tab (): Promise<typeof Typing> {
  let module: typeof Typing | undefined
  await jest.isolateModulesAsync(async () => {
    module = await import('../typing')
  })
  if (module === undefined) throw new Error('The typing module did not load')
  return module
}

beforeEach(() => {
  jest.useFakeTimers()
  records.clear()
  jest.clearAllMocks()
  mockClient.getModel.mockReturnValue(initialModel)
  mockClient.findOne.mockReset().mockImplementation(lookup)
  mockClient.findAllPage.mockReset().mockImplementation(lookupPage)
})

afterEach(() => {
  jest.useRealTimers()
})

it('keeps another tab typing when one tab stops and reports the person once', async () => {
  const first = await tab()
  const second = await tab()
  await Promise.all([first.setTyping(person, objectId, space), second.setTyping(person, objectId, space)])
  expect(records.size).toBe(2)

  const observe = jest.fn()
  const action = first.typing(Object.create(null) as HTMLElement, { socialId: reader, objectId, onTyping: observe })
  expect(observe).toHaveBeenLastCalledWith(new Map([[person, { socialId: person, objectId, status: undefined }]]))
  action.destroy()

  await first.clearTyping(person, objectId)
  expect(records.size).toBe(1)
  await second.clearTyping(person, objectId)
  expect(records.size).toBe(0)
})

it('clears an acknowledged create without waiting for its notification and skips queued heartbeats', async () => {
  const typing = await tab()
  let finish: () => void = () => {}
  const acknowledgement = new Promise<void>((resolve) => {
    finish = resolve
  })
  let reportStarted: () => void = () => {}
  const started = new Promise<void>((resolve) => {
    reportStarted = resolve
  })
  mockClient.createDoc.mockImplementationOnce(async () => {
    reportStarted()
    await acknowledgement
  })

  const create = typing.setTyping(person, objectId, space)
  await started
  const heartbeat = typing.setTyping(person, objectId, space)
  const clear = typing.clearTyping(person, objectId)
  finish()
  await Promise.all([create, heartbeat, clear])

  expect(mockClient.findAllPage).toHaveBeenCalledTimes(1)
  expect(mockClient.createDoc).toHaveBeenCalledTimes(1)
  expect(mockClient.updateDoc).not.toHaveBeenCalled()
  expect(mockClient.removeDoc).toHaveBeenCalledTimes(1)
})

it('clears an acknowledged record before the notification arrives even when the queue was idle', async () => {
  const typing = await tab()
  mockClient.createDoc.mockResolvedValueOnce(undefined)

  await typing.setTyping(person, objectId, space)
  await typing.clearTyping(person, objectId)

  expect(mockClient.findAllPage).toHaveBeenCalledTimes(1)
  expect(mockClient.removeDoc).toHaveBeenCalledTimes(1)
})

it('recreates typing after a clear while the live query still returns the removed record', async () => {
  const typing = await tab()
  await typing.setTyping(person, objectId, space)
  const [record] = Array.from(records.values())

  await typing.clearTyping(person, objectId)
  expect(records.size).toBe(0)
  jest.advanceTimersByTime(3001)
  mockClient.findOne.mockResolvedValueOnce(record)

  await typing.setTyping(person, objectId, space)

  expect(records.get(record._id)?.objectId).toBe(objectId)
  expect(mockClient.updateDoc).not.toHaveBeenCalled()
})

it('checks for expiry after a create acknowledgement arrives late', async () => {
  const typing = await tab()
  const createRecord = mockClient.createDoc.getMockImplementation()
  if (createRecord === undefined) throw new Error('Missing test record writer')
  let acknowledge: () => void = () => {}
  const sent = new Promise<void>((resolve) => {
    acknowledge = resolve
  })
  let reportCreated: () => void = () => {}
  const created = new Promise<void>((resolve) => {
    reportCreated = resolve
  })
  mockClient.createDoc.mockImplementationOnce(async (...args) => {
    await createRecord(...args)
    reportCreated()
    await sent
  })

  const firstWrite = typing.setTyping(person, objectId, space)
  await created
  expect(records.size).toBe(1)
  jest.advanceTimersByTime(6000)
  records.clear()
  acknowledge()
  await firstWrite

  await typing.setTyping(person, objectId, space)
  expect(records.size).toBe(1)
  expect(mockClient.updateDoc).not.toHaveBeenCalled()
})

it('creates a record when the attempted update finds it has expired', async () => {
  const typing = await tab()
  await typing.setTyping(person, objectId, space)
  records.clear()

  await typing.setTyping(person, objectId, space)
  expect(mockClient.updateDoc).toHaveBeenCalledTimes(1)
  expect(records.size).toBe(1)
})

it('does not retry an empty update with a create when the record still exists', async () => {
  const typing = await tab()
  await typing.setTyping(person, objectId, space)
  mockClient.updateDoc.mockResolvedValueOnce({})

  await typing.setTyping(person, objectId, space)

  expect(mockClient.updateDoc).toHaveBeenCalledTimes(1)
  expect(mockClient.createDoc).toHaveBeenCalledTimes(1)
  expect(mockClient.findAllPage).toHaveBeenCalledTimes(2)
})

it('updates the live indicator when a clear resolves without removing it', async () => {
  const typing = await tab()
  await typing.setTyping(person, objectId, space)
  mockClient.removeDoc.mockResolvedValueOnce(false)

  await typing.clearTyping(person, objectId)
  await typing.setTyping(person, objectId, space)

  expect(mockClient.createDoc).toHaveBeenCalledTimes(1)
  expect(mockClient.updateDoc).toHaveBeenCalledTimes(1)
  expect(records.size).toBe(1)
})

it('drops a pending write when the presentation proxy switches workspaces', async () => {
  const typing = await tab()
  let finish: (value: { docs: TypingIndicator[] }) => void = () => {}
  const blocked = new Promise<{ docs: TypingIndicator[] }>((resolve) => {
    finish = resolve
  })
  mockClient.findAllPage.mockReturnValueOnce(blocked)

  const update = typing.setTyping(person, objectId, space)
  await Promise.resolve()
  expect(mockClient.findAllPage).toHaveBeenCalledTimes(1)
  mockClient.getModel.mockReturnValue({})
  finish({ docs: [] })
  await update

  expect(mockClient.createDoc).not.toHaveBeenCalled()
  expect(mockClient.updateDoc).not.toHaveBeenCalled()
})
