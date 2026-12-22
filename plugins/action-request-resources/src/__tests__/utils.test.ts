// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import { EmptyMarkup } from '@hcengineering/text'
import type { Ref, TxOperations } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import { createActionRequests, getMentionedPersons } from '../utils'

const personClass = 'contact:class:Person'
const employeeClass = 'contact:mixin:Employee'

function markup (references: Array<{ id: string, objectClass?: string }>): string {
  return JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: references.map((reference) => ({
          type: 'reference',
          attrs: { id: reference.id, objectclass: reference.objectClass ?? personClass, label: reference.id }
        }))
      }
    ]
  })
}

const isPerson = (objectClass: string): boolean => objectClass === personClass || objectClass === employeeClass

describe('getMentionedPersons', () => {
  it('returns unique mentioned persons and excludes special mentions and the requester', () => {
    const content = markup([
      { id: 'alice', objectClass: employeeClass },
      { id: 'bob' },
      { id: 'alice', objectClass: employeeClass },
      { id: 'contact:mention:Everyone' },
      { id: 'contact:mention:Here' },
      { id: 'issue-1', objectClass: 'tracker:class:Issue' }
    ])

    expect(getMentionedPersons(content, isPerson as never, ['requester' as Ref<Person>])).toEqual(['alice', 'bob'])
  })

  it('returns no recipients for an empty comment', () => {
    expect(getMentionedPersons(EmptyMarkup, isPerson as never)).toEqual([])
  })
})

describe('createActionRequests', () => {
  it('creates one pending request per recipient and preserves mention origin and due date', async () => {
    const addCollection = jest.fn().mockResolvedValue(undefined)
    const commit = jest.fn().mockResolvedValue({ result: true })
    const client = { apply: jest.fn(() => ({ addCollection, commit })) } as unknown as TxOperations
    const issue = { _id: 'issue', space: 'project' } as unknown as Issue

    await createActionRequests(
      client,
      issue,
      'message' as never,
      'requester' as Ref<Person>,
      ['alice', 'bob', 'alice', 'requester'] as Array<Ref<Person>>,
      ['alice'] as Array<Ref<Person>>,
      12345
    )

    expect(addCollection).toHaveBeenCalledTimes(2)
    expect(addCollection.mock.calls[0][5]).toMatchObject({
      requester: 'requester',
      assignee: 'alice',
      status: ActionRequestStatus.Pending,
      viaMention: true,
      dueDate: 12345
    })
    expect(addCollection.mock.calls[1][5]).toMatchObject({ assignee: 'bob', viaMention: false })
    expect(addCollection.mock.calls[0][3]).toBe(actionRequest.mixin.ActionRequestTarget)
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('does not commit an empty operation when no recipient remains', async () => {
    const apply = jest.fn()
    await createActionRequests(
      { apply } as unknown as TxOperations,
      {} as unknown as Issue,
      'message' as never,
      'requester' as Ref<Person>,
      ['requester'] as Array<Ref<Person>>,
      [],
      null
    )
    expect(apply).not.toHaveBeenCalled()
  })

  it('uses the action request class for every created document', async () => {
    const addCollection = jest.fn()
    const client = {
      apply: () => ({ addCollection, commit: jest.fn().mockResolvedValue({ result: true }) })
    } as unknown as TxOperations
    const ids: Array<Ref<ActionRequest>> = await createActionRequests(
      client,
      { _id: 'issue', space: 'space' } as unknown as Issue,
      'message' as never,
      'requester' as Ref<Person>,
      ['alice'] as Array<Ref<Person>>,
      [],
      null
    )
    expect(ids).toHaveLength(1)
    expect(addCollection.mock.calls[0][0]).toBe(actionRequest.class.ActionRequest)
  })

  it('rejects a commit that reports a server refusal', async () => {
    const client = {
      apply: () => ({
        addCollection: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue({ result: false })
      })
    } as unknown as TxOperations

    await expect(
      createActionRequests(
        client,
        { _id: 'issue', space: 'space' } as unknown as Issue,
        'message' as never,
        'requester' as Ref<Person>,
        ['alice'] as Array<Ref<Person>>,
        [],
        null
      )
    ).rejects.toThrow('Action request commit was rejected')
  })
})
