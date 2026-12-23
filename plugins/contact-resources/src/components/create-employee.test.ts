// SPDX-License-Identifier: EPL-2.0

import type { AvatarInfo, AvatarType, Employee, Person } from '@hcengineering/contact'
import type { Blob as PlatformBlob, Data, PersonUuid, Ref, TxOperations } from '@hcengineering/core'
import { saveEmployeePerson } from './create-employee'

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
    avatarType: 'image',
    avatarProps: { color: 'blue' }
  } as unknown as Person
}

function prepareSave (existing: Person | undefined, avatarChanged: boolean, info: Data<AvatarInfo>): SaveHarness {
  const update = jest.fn().mockResolvedValue({})
  const createDoc = jest.fn().mockResolvedValue('new-person')
  const client = { update, createDoc } as unknown as Pick<TxOperations, 'createDoc' | 'update'>
  const person: Data<Person> = {
    name: 'Test,Person',
    city: '',
    avatarType: 'color' as AvatarType,
    personUuid: 'person-uuid' as PersonUuid
  }
  const avatarEditor = { createAvatar: async () => await Promise.resolve(info) }

  return {
    update,
    createDoc,
    save: async () => {
      await saveEmployeePerson(client, existing, person, avatarEditor, 'new-person' as Ref<Employee>, avatarChanged)
    }
  }
}

describe('CreateEmployee avatar persistence', () => {
  it('keeps all avatar fields out of an unchanged existing person update', async () => {
    const existing = existingPerson()
    const { update, save } = prepareSave(existing, false, { avatar: null, avatarType: 'color' as AvatarType })

    await save()

    expect(update).toHaveBeenCalledWith(existing, {
      name: 'Test,Person',
      city: '',
      personUuid: 'person-uuid'
    })
  })

  it('stores a selected avatar on an existing person', async () => {
    const existing = existingPerson()
    const { update, save } = prepareSave(existing, true, {
      avatar: 'new-picture' as Ref<PlatformBlob>,
      avatarType: 'image' as AvatarType,
      avatarProps: { color: 'green' }
    })

    await save()

    expect(update).toHaveBeenCalledWith(existing, {
      name: 'Test,Person',
      city: '',
      personUuid: 'person-uuid',
      avatar: 'new-picture',
      avatarType: 'image',
      avatarProps: { color: 'green' }
    })
  })

  it('keeps the default color avatar for a new person', async () => {
    const { createDoc, save } = prepareSave(undefined, false, { avatar: null, avatarType: 'color' as AvatarType })

    await save()

    expect(createDoc).toHaveBeenCalledWith(
      'contact:class:Person',
      'contact:space:Contacts',
      {
        name: 'Test,Person',
        city: '',
        personUuid: 'person-uuid',
        avatar: null,
        avatarType: 'color',
        avatarProps: undefined
      },
      'new-person'
    )
  })
})
