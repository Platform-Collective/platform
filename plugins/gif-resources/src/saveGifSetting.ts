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

import core, { type TxOperations } from '@hcengineering/core'
import gif, { resolveGifSettings, type GifSettings, type ResolvedGifSettings } from '@hcengineering/gif'

/**
 * Writes one workspace GIF setting. There is a single row (gif.ids.GifSettings); it is created by
 * the first change. A field that was never set stays at its default, so the first write stores only
 * what the admin changed plus the other current value, and a later read resolves the same either way.
 * The server only accepts this from a workspace maintainer or owner (GifMiddleware).
 */
export async function saveGifSetting (client: TxOperations, patch: Partial<ResolvedGifSettings>): Promise<void> {
  const current = await client.findOne(gif.class.GifSettings, { _id: gif.ids.GifSettings })
  if (current === undefined) {
    const next: ResolvedGifSettings = { ...resolveGifSettings(undefined), ...patch }
    await client.createDoc<GifSettings>(gif.class.GifSettings, core.space.Workspace, next, gif.ids.GifSettings)
    return
  }
  await client.update(current, patch)
}
