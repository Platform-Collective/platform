// SPDX-License-Identifier: EPL-2.0
import card from '@hcengineering/card'
import contact, { type Person, type UserProfile } from '@hcengineering/contact'
import { AccountRole, MeasureMetricsContext, TxFactory } from '@hcengineering/core'
import type { AccountUuid, MarkupBlobRef, PersonId, Ref, SessionData } from '@hcengineering/core'
import type { TriggerControl } from '@hcengineering/server-core'
import resources from '../index'

const socialId = 'joining-identity' as PersonId
const accountId = 'joining-account' as AccountUuid

it.each([
  { derived: true, actor: socialId, lookup: contact.mixin.Employee },
  { derived: true, actor: 'different-identity' as PersonId, lookup: contact.class.SocialIdentity },
  { derived: false, actor: socialId, lookup: contact.class.SocialIdentity }
])('looks up the derived profile actor using $lookup', async ({ derived, actor, lookup }) => {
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
  const findAll = jest.fn().mockResolvedValue([])
  const control = {
    ctx,
    findAll,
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

  if (lookup === contact.mixin.Employee) {
    expect(findAll).toHaveBeenCalledWith(ctx, lookup, { personUuid: accountId }, { limit: 1 })
  } else {
    expect(findAll).toHaveBeenCalledWith(ctx, lookup, { _id: actor })
  }
})
