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

import core from '@hcengineering/core'
import gif from '@hcengineering/gif'
import { saveGifSetting } from '../saveGifSetting'

function fakeClient (row: Record<string, unknown> | undefined): any {
  return {
    findOne: jest.fn(async () => row),
    createDoc: jest.fn(async () => undefined),
    update: jest.fn(async () => ({}))
  }
}

describe('saveGifSetting', () => {
  // A workspace has no row until an admin changes something.
  it('creates the single settings row on the first change, filling the other field with its default', async () => {
    const client = fakeClient(undefined)
    await saveGifSetting(client, { autoLoadExternal: true })

    expect(client.createDoc).toHaveBeenCalledWith(
      gif.class.GifSettings,
      core.space.Workspace,
      { enabled: true, autoLoadExternal: true },
      gif.ids.GifSettings
    )
    expect(client.update).not.toHaveBeenCalled()
  })

  it('turning the feature off first stores enabled=false and keeps click-to-load', async () => {
    const client = fakeClient(undefined)
    await saveGifSetting(client, { enabled: false })
    expect(client.createDoc.mock.calls[0][2]).toEqual({ enabled: false, autoLoadExternal: false })
  })

  it('updates only the changed field once the row exists', async () => {
    const row = { _id: gif.ids.GifSettings, enabled: true, autoLoadExternal: false }
    const client = fakeClient(row)
    await saveGifSetting(client, { enabled: false })

    expect(client.update).toHaveBeenCalledWith(row, { enabled: false })
    expect(client.createDoc).not.toHaveBeenCalled()
  })
})
