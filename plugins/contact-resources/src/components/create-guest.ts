// SPDX-License-Identifier: EPL-2.0

import { AvatarType } from '@hcengineering/contact'
import type { Person } from '@hcengineering/contact'
import type { Data, Ref, TxOperations } from '@hcengineering/core'
import contact from '../plugin'

export async function saveGuestPerson (
  client: Pick<TxOperations, 'createDoc' | 'update'>,
  existingPerson: Person | undefined,
  person: Omit<Data<Person>, 'avatarType'>,
  id: Ref<Person>
): Promise<void> {
  if (existingPerson === undefined) {
    const data: Data<Person> = { ...person, avatarType: AvatarType.COLOR }
    await client.createDoc(contact.class.Person, contact.space.Contacts, data, id)
  } else {
    await client.update(existingPerson, { name: person.name, personUuid: person.personUuid })
  }
}
