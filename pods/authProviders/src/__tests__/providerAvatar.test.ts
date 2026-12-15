//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { loginOrSignUpWithProvider } from '@hcengineering/account'
import { type MeasureContext, SocialIdType } from '@hcengineering/core'
import { getProviderAvatarUrl, handleProviderAuth } from '../utils'

// Avatar handling does not use account storage or its database adapters.
jest.mock('@hcengineering/account', () => ({
  joinWithProvider: jest.fn(),
  loginOrSignUpWithProvider: jest.fn()
}))

describe('getProviderAvatarUrl', () => {
  test('reads the OIDC picture claim', () => {
    expect(getProviderAvatarUrl({ sub: 'user', picture: 'https://idp.example.com/u/1.png' })).toBe(
      'https://idp.example.com/u/1.png'
    )
  })

  test('reads the first passport profile photo (Google, GitHub)', () => {
    expect(
      getProviderAvatarUrl({
        photos: [{ value: 'https://avatars.example.com/u/1?v=4' }, { value: 'https://other.example.com/2' }]
      })
    ).toBe('https://avatars.example.com/u/1?v=4')
  })

  test('falls back to photos when the picture claim is not a usable url', () => {
    expect(
      getProviderAvatarUrl({ picture: 'javascript:alert(1)', photos: [{ value: 'https://idp.example.com/a' }] })
    ).toBe('https://idp.example.com/a')
  })

  test('returns undefined when there is no usable avatar', () => {
    expect(getProviderAvatarUrl(undefined)).toBeUndefined()
    expect(getProviderAvatarUrl('user')).toBeUndefined()
    expect(getProviderAvatarUrl({})).toBeUndefined()
    expect(getProviderAvatarUrl({ picture: '' })).toBeUndefined()
    expect(getProviderAvatarUrl({ picture: { url: 'https://idp.example.com/a' } })).toBeUndefined()
    expect(getProviderAvatarUrl({ photos: 'https://idp.example.com/a' })).toBeUndefined()
    expect(getProviderAvatarUrl({ photos: [{ value: 'data:image/png;base64,AAAA' }] })).toBeUndefined()
    expect(getProviderAvatarUrl({ picture: 'http://idp.example.com/a.png' })).toBeUndefined()
  })
})

describe('handleProviderAuth avatar', () => {
  const measureCtx = { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as MeasureContext

  async function authenticate (user: unknown, avatarUrl?: string): Promise<void> {
    await handleProviderAuth(
      measureCtx,
      {} as any,
      {},
      'https://front.example',
      'openid',
      undefined,
      user,
      'user@example.com',
      'Ada',
      'Lovelace',
      { type: SocialIdType.OIDC, value: 'subject' },
      false,
      undefined,
      avatarUrl
    )
  }

  beforeEach(() => {
    jest.clearAllMocks()
    ;(loginOrSignUpWithProvider as jest.Mock).mockResolvedValue({ account: 'account', token: 'token' })
  })

  test('uses an avatar url passed explicitly by the provider callback', async () => {
    await authenticate(undefined, 'https://idp.example.com/u/1.png')

    expect((loginOrSignUpWithProvider as jest.Mock).mock.calls[0][9]).toBe('https://idp.example.com/u/1.png')
  })

  test('reads the avatar from the passport profile when none is passed explicitly', async () => {
    await authenticate({ photos: [{ value: 'https://avatars.example.com/u/1' }] })

    expect((loginOrSignUpWithProvider as jest.Mock).mock.calls[0][9]).toBe('https://avatars.example.com/u/1')
  })

  test('passes no avatar when the provider sends none', async () => {
    await authenticate(undefined)

    expect((loginOrSignUpWithProvider as jest.Mock).mock.calls[0][9]).toBeUndefined()
  })
})
