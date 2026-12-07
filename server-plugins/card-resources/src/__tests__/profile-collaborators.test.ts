// SPDX-License-Identifier: EPL-2.0
import card from '@hcengineering/card'
import contact, { type Person, type UserProfile } from '@hcengineering/contact'
import { AccountRole, MeasureMetricsContext, TxFactory } from '@hcengineering/core'
import type { AccountUuid, MarkupBlobRef, PersonId, Ref, SessionData } from '@hcengineering/core'
import type { TriggerControl } from '@hcengineering/server-core'
import resources from '../index'

const socialId = 'joining-identity' as PersonId
const accountId = 'joining-account' as AccountUuid

async function createProfile (
  derived: boolean,
  actor: PersonId
): Promise<{ findAll: jest.Mock, domainRequest: jest.Mock }> {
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
  // Nothing is stored yet: on a first join neither the SocialIdentity nor the Employee exists
  // when the profile trigger runs.
  const findAll = jest.fn().mockResolvedValue([])
  const domainRequest = jest.fn().mockResolvedValue({})
  const control = {
    ctx,
    findAll,
    domainRequest,
    queryFind: jest.fn().mockResolvedValue([])
  } as unknown as TriggerControl
  const tx = new TxFactory(actor, derived).createTxCreateDoc<UserProfile>(
    contact.class.UserProfile,
    card.space.Default,
    {
      person: 'joining-person' as Ref<Person>,
      title: 'Joining person',
      rank: '0|test:',
      content: '' as MarkupBlobRef,
      parentInfo: [],
      blobs: {}
    }
  )

  await (await resources()).trigger.OnCardCreate([tx], control)
  return { findAll, domainRequest }
}

it('adds the session account as collaborator of its derived profile before the Employee exists', async () => {
  const { findAll, domainRequest } = await createProfile(true, socialId)

  expect(findAll).not.toHaveBeenCalledWith(expect.anything(), contact.class.SocialIdentity, { _id: socialId })
  expect(domainRequest).toHaveBeenCalledTimes(1)
  expect(domainRequest.mock.calls[0][2].event).toMatchObject({
    cardType: contact.class.UserProfile,
    collaborators: [accountId],
    socialId
  })
})

it.each([
  { derived: true, actor: 'different-identity' as PersonId },
  { derived: false, actor: socialId }
])('resolves other profile actors through their SocialIdentity (derived: $derived)', async ({ derived, actor }) => {
  const { findAll, domainRequest } = await createProfile(derived, actor)

  expect(findAll).toHaveBeenCalledWith(expect.anything(), contact.class.SocialIdentity, { _id: actor })
  expect(domainRequest).not.toHaveBeenCalled()
})
