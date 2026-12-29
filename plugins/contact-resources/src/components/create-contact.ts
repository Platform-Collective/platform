// SPDX-License-Identifier: EPL-2.0

import type { Channel, Person, SocialIdentity, SocialIdentityRef } from '@hcengineering/contact'
import { buildSocialIdString, SocialIdType, type AccountRole } from '@hcengineering/core'
import type { AttachedData, Ref, TxOperations } from '@hcengineering/core'
import contact from '../plugin'

export function normalizeEmail (email: string): string {
  return email.trim().toLowerCase()
}

/**
 * Social keys under which the same email address may be stored: the account service
 * lowercases addresses, but older identities keep the spelling that was entered.
 */
export function emailSocialKeys (email: string): string[] {
  const entered = email.trim()
  const keys = [entered.toLowerCase(), entered].map((value) => buildSocialIdString({ type: SocialIdType.EMAIL, value }))
  return keys.filter((key, index) => keys.indexOf(key) === index)
}

export interface ExistingContact {
  identity: SocialIdentity | undefined
  person: Person | undefined
  // Person to save to: the existing one, the owner of a dangling identity, or the prepared new id
  personRef: Ref<Person>
}

export async function findExistingContact (
  client: Pick<TxOperations, 'findOne'>,
  socialId: SocialIdentityRef,
  email: string,
  newPersonRef: Ref<Person>
): Promise<ExistingContact> {
  const identity =
    (await client.findOne(contact.class.SocialIdentity, { _id: socialId })) ??
    (await client.findOne(contact.class.SocialIdentity, { key: { $in: emailSocialKeys(email) } }))
  const person =
    identity !== undefined ? await client.findOne(contact.class.Person, { _id: identity.attachedTo }) : undefined
  // A dangling identity keeps its owner id, so recreating the person under that id restores the link
  return { identity, person, personRef: person?._id ?? identity?.attachedTo ?? newPersonRef }
}

export async function completeContactCreation (
  client: Pick<TxOperations, 'findAll' | 'addCollection'>,
  personRef: Ref<Person>,
  existingId: Pick<SocialIdentity, '_id'> | undefined,
  socialId: SocialIdentityRef,
  mail: string,
  role: AccountRole,
  channels: Array<AttachedData<Channel>>,
  sendInvite: (email: string, role: AccountRole) => Promise<void>
): Promise<void> {
  const value = normalizeEmail(mail)
  if (existingId === undefined) {
    await client.addCollection(
      contact.class.SocialIdentity,
      contact.space.Contacts,
      personRef,
      contact.class.Person,
      'socialIds',
      {
        type: SocialIdType.EMAIL,
        value,
        key: buildSocialIdString({ type: SocialIdType.EMAIL, value })
      },
      socialId
    )
  }
  await sendInvite(value, role)
  await addPersonChannels(client, personRef, channels)
}

export async function addPersonChannels<T extends Person> (
  client: Pick<TxOperations, 'findAll' | 'addCollection'>,
  personRef: Ref<T>,
  channels: Array<AttachedData<Channel>>
): Promise<void> {
  const existingChannels = await client.findAll(contact.class.Channel, { attachedTo: personRef })
  const processedChannels: Array<Pick<Channel, 'provider' | 'value'>> = [...existingChannels]

  for (const channel of channels) {
    const isEmail = channel.provider === contact.channelProvider.Email
    const value = isEmail ? normalizeEmail(channel.value) : channel.value
    const exists = processedChannels.some(
      (existingChannel) =>
        existingChannel.provider === channel.provider &&
        (isEmail ? normalizeEmail(existingChannel.value) : existingChannel.value) === value
    )
    if (exists) continue

    await client.addCollection(
      contact.class.Channel,
      contact.space.Contacts,
      personRef,
      contact.class.Person,
      'channels',
      {
        value,
        provider: channel.provider
      }
    )
    processedChannels.push({ provider: channel.provider, value })
  }
}
