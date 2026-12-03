// SPDX-License-Identifier: EPL-2.0
import { isBravePushRegistrationFailure } from './brave-push'

it('identifies a Brave push registration failure', async () => {
  const navigator = { brave: { isBrave: async () => true } } as Navigator
  await expect(isBravePushRegistrationFailure(new Error('registration failed'), navigator)).resolves.toBe(true)
})

it('preserves the permission denial result in Brave', async () => {
  const isBrave = jest.fn().mockResolvedValue(true)
  const error = new Error('permission denied')
  error.name = 'NotAllowedError'

  await expect(isBravePushRegistrationFailure(error, { brave: { isBrave } } as Navigator)).resolves.toBe(false)
  expect(isBrave).not.toHaveBeenCalled()
})

it('keeps the generic error when Brave detection rejects', async () => {
  const isBrave = jest.fn().mockRejectedValue(new Error('detection failed'))
  await expect(isBravePushRegistrationFailure(new Error(), { brave: { isBrave } } as Navigator)).resolves.toBe(false)
})
