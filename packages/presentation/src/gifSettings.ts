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

import gif, { DEFAULT_GIF_SETTINGS, resolveGifSettings, type ResolvedGifSettings } from '@hcengineering/gif'
import { readable, type Readable } from 'svelte/store'
import { createQuery } from './utils'

/**
 * The workspace GIF settings (GIF feature on/off, automatic loading of GIPHY GIFs). The query runs
 * while something is subscribed and all subscribers share it. Until the first answer arrives, and
 * for a workspace without a settings row, the value is the default: GIPHY GIFs behind a click.
 * That is the safe direction, since a reader's browser never contacts GIPHY before the setting is
 * known.
 */
export const gifSettings: Readable<ResolvedGifSettings> = readable(DEFAULT_GIF_SETTINGS, (set) => {
  // A readable keeps its last value after the last subscriber leaves. Reset it, so a later
  // subscriber never sees a stale opt-in while the new query is still pending.
  set(DEFAULT_GIF_SETTINGS)
  const query = createQuery(true)
  query.query(gif.class.GifSettings, { _id: gif.ids.GifSettings }, (res) => {
    set(resolveGifSettings(res[0]))
  })
  return () => {
    query.unsubscribe()
  }
})
