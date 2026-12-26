// SPDX-License-Identifier: EPL-2.0

import type { AvatarInfo, Employee, Person } from '@hcengineering/contact'
import type { Data, DocumentUpdate, Ref, TxOperations } from '@hcengineering/core'
import contact from '../plugin'

interface AvatarEditor {
  createAvatar: () => Promise<Data<AvatarInfo>>
}

export async function saveEmployeePerson (
  client: Pick<TxOperations, 'createDoc' | 'update'>,
  existingPerson: Person | undefined,
  person: Data<Person>,
  avatarEditor: AvatarEditor,
  id: Ref<Employee>,
  avatarChanged: boolean
): Promise<void> {
  const info = await avatarEditor.createAvatar()
  if (existingPerson === undefined || avatarChanged) {
    person.avatar = info.avatar
    person.avatarType = info.avatarType
    person.avatarProps = info.avatarProps
  }

  if (existingPerson === undefined) {
    await client.createDoc(contact.class.Person, contact.space.Contacts, person, id)
  } else {
    const update: DocumentUpdate<Person> = { ...person }
    delete update.city
    if (!avatarChanged) {
      delete update.avatar
      delete update.avatarType
      delete update.avatarProps
    }
    await client.update(existingPerson, update)
  }
}
