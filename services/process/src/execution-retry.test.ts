// SPDX-License-Identifier: EPL-2.0

import { RestHttpError } from '@hcengineering/api-client'
import cardPlugin from '@hcengineering/card'
import { type MeasureContext, type PersonId, TxFactory, type TxOperations } from '@hcengineering/core'
import process, { type Execution, type Transition } from '@hcengineering/process'
import { type ProcessControl } from '@hcengineering/server-process'

import { executeTransition } from './main'

jest.mock('./config', () => ({ default: { QueueRegion: '', CollaboratorURL: '' } }))
jest.mock('./collaborator', () => ({ createCollaboratorClient: jest.fn() }))
jest.mock('./utils', () => ({ SERVICE_NAME: 'process-service-test', getClient: jest.fn(), releaseClient: jest.fn() }))

describe('process transition retry', () => {
  const execution = {
    _id: 'execution',
    _class: process.class.Execution,
    space: 'space',
    process: 'process',
    card: 'card',
    currentState: 'from',
    status: 'active',
    rollback: [],
    context: {}
  } as unknown as Execution
  const transition = {
    _id: 'transition',
    from: 'from',
    to: 'to',
    process: 'process',
    trigger: 'trigger',
    actions: []
  } as unknown as Transition

  function createControl (client: Partial<TxOperations>): ProcessControl {
    return {
      client: { txFactory: new TxFactory('caller' as PersonId), ...client } as TxOperations,
      ctx: { info: jest.fn(), error: jest.fn() } as unknown as MeasureContext,
      cache: new Map(),
      messageId: 'message'
    } as ProcessControl
  }

  it('rethrows an unknown outcome from the transition transaction', async () => {
    const error = new RestHttpError(500)
    error.outcomeUnknown = true
    const tx = jest.fn().mockRejectedValue(error)
    const update = jest.fn().mockResolvedValue({})
    const model = {
      findObject: jest.fn((id: string) => ({ _id: id })),
      findAllSync: jest.fn().mockReturnValue([])
    }
    const findOne = jest.fn(async (_class: unknown) => (_class === cardPlugin.class.Card ? { _id: 'card' } : undefined))
    const control = createControl({
      tx,
      update,
      findOne: findOne as TxOperations['findOne'],
      getModel: jest.fn().mockReturnValue(model),
      getHierarchy: jest.fn().mockReturnValue({ as: jest.fn().mockReturnValue({}) })
    })

    await expect(executeTransition(execution, transition, control)).rejects.toBe(error)
    expect(update).not.toHaveBeenCalled()
  })

  it('skips a transition already logged for the same queue message', async () => {
    const tx = jest.fn()
    const findOne = jest.fn().mockResolvedValue({ _id: 'message_execution_transition_1' })
    const control = createControl({ tx, findOne: findOne as TxOperations['findOne'] })

    await expect(executeTransition(execution, transition, control)).resolves.toBeUndefined()
    expect(tx).not.toHaveBeenCalled()
  })
})
