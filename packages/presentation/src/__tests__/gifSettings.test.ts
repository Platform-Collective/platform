/** @jest-environment jsdom */
//
// Copyright © 2026 Hardcore Engineering Inc.
// Copyright © 2026 Exaviz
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

import { get } from 'svelte/store'
import { gifSettings } from '../gifSettings'

// The live query is driven by hand: each createQuery call records its callback, and the test
// decides when (and whether) an answer arrives.
const queries: Array<{ answer: (res: any[]) => void, unsubscribe: jest.Mock }> = []
jest.mock('../utils', () => ({
  createQuery: () => {
    const entry: any = { unsubscribe: jest.fn() }
    queries.push(entry)
    return {
      query: (_class: any, _query: any, cb: (res: any[]) => void) => {
        entry.answer = cb
      },
      unsubscribe: entry.unsubscribe
    }
  }
}))

jest.mock('@hcengineering/gif', () => {
  const DEFAULT_GIF_SETTINGS = { enabled: true, autoLoadExternal: false }
  return {
    __esModule: true,
    default: { class: { GifSettings: 'gif:class:GifSettings' }, ids: { GifSettings: 'gif:ids:GifSettings' } },
    DEFAULT_GIF_SETTINGS,
    resolveGifSettings: (row: any) => (row === undefined ? DEFAULT_GIF_SETTINGS : { enabled: true, ...row })
  }
})

describe('gifSettings', () => {
  beforeEach(() => {
    queries.length = 0
  })

  it('starts as click-to-load before any answer arrives', () => {
    const unsubscribe = gifSettings.subscribe(() => {})
    expect(get(gifSettings).autoLoadExternal).toBe(false)
    unsubscribe()
  })

  it('does not keep an earlier opt-in when resubscribed while the new query is pending', () => {
    const first = gifSettings.subscribe(() => {})
    queries[0].answer([{ autoLoadExternal: true }])
    expect(get(gifSettings).autoLoadExternal).toBe(true)
    first()

    const seen: boolean[] = []
    const second = gifSettings.subscribe((v) => seen.push(v.autoLoadExternal))
    expect(queries).toHaveLength(2)
    expect(seen[seen.length - 1]).toBe(false)
    expect(seen).not.toContain(true)
    second()
  })
})
