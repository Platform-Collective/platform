// SPDX-License-Identifier: EPL-2.0
import card from '@hcengineering/card'
import contact, { type Person, type PersonSpace, type UserProfile } from '@hcengineering/contact'
import core, { AccountRole, MeasureMetricsContext, TxFactory } from '@hcengineering/core'
import type { AccountUuid, Class, Doc, MarkupBlobRef, PersonId, Ref, SessionData, Space } from '@hcengineering/core'
import type { TriggerControl } from '@hcengineering/server-core'
import resources from '../index'

const socialId = 'joining-identity' as PersonId
const accountId = 'joining-account' as AccountUuid
const personId = 'joining-person' as Ref<Person>
const personSpaceId = 'joining-person-space' as Ref<PersonSpace>

interface ProfileCase {
  derived: boolean
  actor: PersonId
  space?: Ref<Space>
  personSpaces?: Array<Pick<PersonSpace, '_id' | 'person'>>
}

async function createProfile ({
  derived,
  actor,
  space = card.space.Default,
  personSpaces = []
}: ProfileCase): Promise<{ findAll: jest.Mock, domainRequest: jest.Mock }> {
  const ctx = new MeasureMetricsContext('profile-collaborators', {})
  const session: Pick<SessionData, 'account'> = {
    account: {
      uuid: accountId,
      role: AccountRole.User,
      primarySocialId: socialId,
      socialIds: [socialId],
      fullSocialIds: []
    }
  }
  ctx.contextData = session
  // On a first join neither the SocialIdentity nor the Employee exists when the profile trigger
  // runs; only the Person has been stored.
  const findAll = jest.fn(async (_ctx: unknown, _class: Ref<Class<Doc>>) =>
    _class === contact.class.Person ? [{ _id: personId, personUuid: accountId }] : []
  )
  const domainRequest = jest.fn().mockResolvedValue({})
  const control = {
    ctx,
    findAll,
    domainRequest,
    queryFind: jest.fn().mockResolvedValue(personSpaces)
  } as unknown as TriggerControl
  const tx = new TxFactory(actor, derived).createTxCreateDoc<UserProfile>(contact.class.UserProfile, space, {
    person: personId,
    title: 'Joining person',
    rank: '0|test:',
    content: '' as MarkupBlobRef,
    parentInfo: [],
    blobs: {}
  })

  await (await resources()).trigger.OnCardCreate([tx], control)
  return { findAll, domainRequest }
}

it('adds the session account as collaborator of its derived profile before the Employee exists', async () => {
  const { findAll, domainRequest } = await createProfile({ derived: true, actor: socialId })

  expect(findAll).not.toHaveBeenCalledWith(expect.anything(), contact.class.SocialIdentity, { _id: socialId })
  expect(domainRequest).toHaveBeenCalledTimes(1)
  expect(domainRequest.mock.calls[0][2].event).toMatchObject({
    cardType: contact.class.UserProfile,
    collaborators: [accountId],
    socialId
  })
})

it('adds the session account only once when its profile is in its own person space', async () => {
  const { domainRequest } = await createProfile({
    derived: true,
    actor: socialId,
    space: personSpaceId,
    personSpaces: [{ _id: personSpaceId, person: personId }]
  })

  expect(domainRequest).toHaveBeenCalledTimes(1)
  expect(domainRequest.mock.calls[0][2].event.collaborators).toEqual([accountId])
})

it.each([
  { derived: true, actor: 'different-identity' as PersonId },
  { derived: false, actor: socialId }
])('resolves other profile actors through their SocialIdentity (derived: $derived)', async ({ derived, actor }) => {
  const { findAll, domainRequest } = await createProfile({ derived, actor })

  expect(findAll).toHaveBeenCalledWith(expect.anything(), contact.class.SocialIdentity, { _id: actor })
  expect(domainRequest).not.toHaveBeenCalled()
})

it('does not add a collaborator for profiles created by the system account', async () => {
  const { findAll, domainRequest } = await createProfile({ derived: true, actor: core.account.System })

  expect(findAll).not.toHaveBeenCalledWith(expect.anything(), contact.class.SocialIdentity, expect.anything())
  expect(domainRequest).not.toHaveBeenCalled()
})
