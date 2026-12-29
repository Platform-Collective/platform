// SPDX-License-Identifier: EPL-2.0

import { type PersonUuid } from '@hcengineering/core'
import { type ClientSessionCtx, type Session } from '@hcengineering/server-core'

import { findEnsuredPerson } from '../rpc'

describe('findEnsuredPerson', () => {
  it('returns the stored winner instead of a competing request person ID', async () => {
    const stored = { _id: 'stored-person', personUuid: 'person-uuid' }
    const findAllRaw = jest.fn().mockResolvedValue([stored])
    const session = { findAllRaw } as unknown as Session

    const ctx = {} as unknown as ClientSessionCtx
    await expect(findEnsuredPerson(ctx, session, 'person-uuid' as PersonUuid)).resolves.toBe(stored)
    expect(findAllRaw).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { personUuid: 'person-uuid' },
      { limit: 1 }
    )
  })
})
