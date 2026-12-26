// SPDX-License-Identifier: EPL-2.0

import type { Channel, Person, SocialIdentity, SocialIdentityRef } from '@hcengineering/contact'
import { AccountRole } from '@hcengineering/core'
import type { AttachedData, Ref, TxOperations } from '@hcengineering/core'
import contact from '../../plugin'
import { addPersonChannels, completeContactCreation, emailSocialKeys, findExistingContact } from '../create-contact'

const generatedId = 'generated-person' as Ref<Person>
const existingId = 'existing-person' as Ref<Person>
const emailChannel: AttachedData<Channel> = {
  provider: contact.channelProvider.Email,
  value: 'Person@Example.com'
}

function createClientMock (existingChannels: Array<Pick<Channel, 'provider' | 'value'>> = []): {
  client: Pick<TxOperations, 'findAll' | 'addCollection'>
  findAll: jest.Mock
  addCollection: jest.Mock
} {
  const findAll = jest.fn().mockResolvedValue(existingChannels)
  const addCollection = jest.fn().mockResolvedValue('new-channel')
  const client = { findAll, addCollection } as unknown as Pick<TxOperations, 'findAll' | 'addCollection'>

  return { client, findAll, addCollection }
}

describe('addPersonChannels', () => {
  it('uses the existing person for new channels', async () => {
    const { client, findAll, addCollection } = createClientMock()

    await addPersonChannels(client, existingId, [emailChannel])

    expect(findAll).toHaveBeenCalledWith(contact.class.Channel, { attachedTo: existingId })
    expect(addCollection).toHaveBeenCalledWith(
      contact.class.Channel,
      contact.space.Contacts,
      existingId,
      contact.class.Person,
      'channels',
      { provider: contact.channelProvider.Email, value: 'person@example.com' }
    )
  })

  it('uses the generated reference for a new person', async () => {
    const { client, findAll, addCollection } = createClientMock()

    await addPersonChannels(client, generatedId, [emailChannel])

    expect(findAll).toHaveBeenCalledWith(contact.class.Channel, { attachedTo: generatedId })
    expect(addCollection).toHaveBeenCalledWith(
      contact.class.Channel,
      contact.space.Contacts,
      generatedId,
      contact.class.Person,
      'channels',
      { provider: contact.channelProvider.Email, value: 'person@example.com' }
    )
  })

  it('does not duplicate an existing email channel', async () => {
    const { client, addCollection } = createClientMock([
      { provider: contact.channelProvider.Email, value: 'person@example.com' }
    ])

    await addPersonChannels(client, existingId, [emailChannel])

    expect(addCollection).not.toHaveBeenCalled()
  })

  it('adds duplicate form entries only once', async () => {
    const { client, addCollection } = createClientMock()

    await addPersonChannels(client, generatedId, [emailChannel, { ...emailChannel }])

    expect(addCollection).toHaveBeenCalledTimes(1)
  })
})

describe('completeContactCreation', () => {
  const socialId = 'social-id' as SocialIdentityRef
  const existingSocialId: Pick<SocialIdentity, '_id'> = { _id: socialId }

  it('keeps an existing identity and still sends the invitation and adds channels', async () => {
    const { client, addCollection } = createClientMock()
    const sendInvite = jest.fn(async () => {})

    await completeContactCreation(
      client,
      existingId,
      existingSocialId,
      socialId,
      'person@example.com',
      AccountRole.User,
      [emailChannel],
      sendInvite
    )

    expect(sendInvite).toHaveBeenCalledWith('person@example.com', AccountRole.User)
    expect(addCollection).toHaveBeenCalledTimes(1)
    expect(addCollection).toHaveBeenCalledWith(
      contact.class.Channel,
      contact.space.Contacts,
      existingId,
      contact.class.Person,
      'channels',
      { provider: contact.channelProvider.Email, value: 'person@example.com' }
    )
  })

  it('does not add a second identity when one with another id already exists', async () => {
    const { client, addCollection } = createClientMock()
    const sendInvite = jest.fn(async () => {})

    await completeContactCreation(
      client,
      existingId,
      { _id: 'stored-id' as SocialIdentityRef },
      socialId,
      'jane@example.com',
      AccountRole.User,
      [],
      sendInvite
    )

    expect(addCollection).not.toHaveBeenCalled()
    expect(sendInvite).toHaveBeenCalledWith('jane@example.com', AccountRole.User)
  })

  it('adds a new identity with the account-provided id', async () => {
    const { client, addCollection } = createClientMock()
    const sendInvite = jest.fn(async () => {})

    await completeContactCreation(
      client,
      generatedId,
      undefined,
      socialId,
      'person@example.com',
      AccountRole.User,
      [],
      sendInvite
    )

    expect(addCollection).toHaveBeenCalledWith(
      contact.class.SocialIdentity,
      contact.space.Contacts,
      generatedId,
      contact.class.Person,
      'socialIds',
      {
        type: 'email',
        value: 'person@example.com',
        key: 'email:person@example.com'
      },
      socialId
    )
  })

  it('normalizes mixed-case email for the identity and invitation', async () => {
    const { client, addCollection } = createClientMock()
    const sendInvite = jest.fn(async () => {})

    await completeContactCreation(
      client,
      generatedId,
      undefined,
      socialId,
      ' Jane@Example.com ',
      AccountRole.Guest,
      [],
      sendInvite
    )

    expect(addCollection).toHaveBeenCalledWith(
      contact.class.SocialIdentity,
      contact.space.Contacts,
      generatedId,
      contact.class.Person,
      'socialIds',
      {
        type: 'email',
        value: 'jane@example.com',
        key: 'email:jane@example.com'
      },
      socialId
    )
    expect(sendInvite).toHaveBeenCalledWith('jane@example.com', AccountRole.Guest)
  })
})

describe('findExistingContact', () => {
  const socialId = 'social-id' as SocialIdentityRef
  const newRef = 'new-person' as Ref<Person>
  const person = { _id: existingId } as unknown as Person

  function createLookupClient (
    identities: Array<Pick<SocialIdentity, '_id' | 'key' | 'attachedTo'>>,
    persons: Person[]
  ): Pick<TxOperations, 'findOne'> {
    const findOne = async (_class: unknown, query: any): Promise<any> => {
      if (_class === contact.class.SocialIdentity) {
        return identities.find((it) =>
          query._id !== undefined ? it._id === query._id : query.key.$in.includes(it.key)
        )
      }
      return persons.find((it) => it._id === query._id)
    }
    return { findOne }
  }

  it('finds an identity stored with the spelling that was entered', async () => {
    const stored = { _id: socialId, key: 'email:Jane@Example.com', attachedTo: existingId }
    const client = createLookupClient([stored], [person])

    const result = await findExistingContact(client, 'other-id' as SocialIdentityRef, 'Jane@Example.com', newRef)

    expect(result.person).toBe(person)
    expect(result.personRef).toBe(existingId)
  })

  it('finds the identity by id when the address differs only in case', async () => {
    const stored = { _id: socialId, key: 'email:Jane@Example.com', attachedTo: existingId }
    const client = createLookupClient([stored], [person])

    const result = await findExistingContact(client, socialId, 'jane@example.com', newRef)

    expect(result.identity).toBe(stored)
    expect(result.personRef).toBe(existingId)
  })

  it('uses the prepared id when nothing exists', async () => {
    const result = await findExistingContact(createLookupClient([], []), socialId, 'jane@example.com', newRef)

    expect(result).toEqual({ identity: undefined, person: undefined, personRef: newRef })
  })

  it('reuses the owner id of an identity whose person is gone', async () => {
    const stored = { _id: socialId, key: 'email:jane@example.com', attachedTo: existingId }
    const client = createLookupClient([stored], [])

    const result = await findExistingContact(client, socialId, 'jane@example.com', newRef)

    expect(result.person).toBeUndefined()
    expect(result.personRef).toBe(existingId)
  })
})

describe('emailSocialKeys', () => {
  it('lists the lowercase and the entered spelling once each', () => {
    expect(emailSocialKeys(' Jane@Example.com ')).toEqual(['email:jane@example.com', 'email:Jane@Example.com'])
    expect(emailSocialKeys('jane@example.com')).toEqual(['email:jane@example.com'])
  })
})
