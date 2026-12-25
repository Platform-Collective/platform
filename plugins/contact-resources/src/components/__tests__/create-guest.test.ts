// SPDX-License-Identifier: EPL-2.0

import { AvatarType } from '@hcengineering/contact'
import type { Person } from '@hcengineering/contact'
import type { Data, PersonUuid, Ref, TxOperations } from '@hcengineering/core'
import { saveGuestPerson } from '../create-guest'

interface SaveHarness {
  save: () => Promise<void>
  update: jest.Mock
  createDoc: jest.Mock
}

function existingPerson (): Person {
  return {
    _id: 'existing-person',
    _class: 'contact:class:Person',
    space: 'contact:space:Contacts',
    modifiedBy: 'core:account:System',
    modifiedOn: 1,
    name: 'Existing Person',
    city: 'Vienna',
    personUuid: 'existing-person-uuid',
    avatar: 'old-picture',
    avatarType: 'image'
  } as unknown as Person
}

function prepareSave (existing: Person | undefined): SaveHarness {
  const update = jest.fn().mockResolvedValue({})
  const createDoc = jest.fn().mockResolvedValue('new-person')
  const client = { update, createDoc } as unknown as Pick<TxOperations, 'createDoc' | 'update'>
  const person: Omit<Data<Person>, 'avatarType'> = {
    name: 'Doe,Jane',
    city: '',
    personUuid: 'person-uuid' as PersonUuid
  }

  return {
    update,
    createDoc,
    save: async () => {
      await saveGuestPerson(client, existing, person, 'new-person' as Ref<Person>)
    }
  }
}

describe('CreateGuest person persistence', () => {
  it('keeps the city and avatar of an existing person', async () => {
    const existing = existingPerson()
    const { update, save } = prepareSave(existing)

    await save()

    expect(update).toHaveBeenCalledWith(existing, {
      name: 'Doe,Jane',
      personUuid: 'person-uuid'
    })
  })

  it('creates a new person with an empty city and a color avatar', async () => {
    const { createDoc, save } = prepareSave(undefined)

    await save()

    expect(createDoc).toHaveBeenCalledWith(
      'contact:class:Person',
      'contact:space:Contacts',
      {
        name: 'Doe,Jane',
        city: '',
        personUuid: 'person-uuid',
        avatarType: AvatarType.COLOR
      },
      'new-person'
    )
  })
})
