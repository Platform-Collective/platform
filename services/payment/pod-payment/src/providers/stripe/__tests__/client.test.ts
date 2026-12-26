// SPDX-License-Identifier: EPL-2.0

import Stripe from 'stripe'
import type { MeasureContext } from '@hcengineering/core'
import { StripeClient } from '../client'

jest.mock('stripe')

test('updates plan metadata when switching prices', async () => {
  const sdk = {
    subscriptions: {
      retrieve: jest.fn().mockResolvedValue({
        metadata: { workspaceUuid: 'workspace-1', accountUuid: 'account-1', subscriptionPlan: 'common' },
        items: { data: [{ id: 'item-1' }] }
      }),
      update: jest.fn().mockResolvedValue({ id: 'sub-1' })
    }
  }
  ;(Stripe as unknown as jest.Mock).mockImplementation(() => sdk)
  const ctx = {
    with: jest.fn(async (_name: string, _params: Record<string, unknown>, fn: () => Promise<unknown>) => await fn())
  } as unknown as MeasureContext
  const client = new StripeClient('api-key')
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const update = client.updateSubscription as (
    ctx: MeasureContext,
    subscriptionId: string,
    priceId: string,
    plan: string
  ) => Promise<Stripe.Subscription>

  await update.call(client, ctx, 'sub-1', 'price-2', 'rare')

  expect(sdk.subscriptions.update).toHaveBeenCalledWith(
    'sub-1',
    expect.objectContaining({
      items: [{ id: 'item-1', price: 'price-2' }],
      metadata: {
        workspaceUuid: 'workspace-1',
        accountUuid: 'account-1',
        subscriptionType: 'tier',
        subscriptionPlan: 'rare'
      }
    })
  )
})
