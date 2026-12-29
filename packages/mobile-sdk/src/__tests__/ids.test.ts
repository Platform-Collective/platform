//
// Copyright © 2026 TraceX SAS.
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

import origActivity from '@hcengineering/activity'
import origAttachment from '@hcengineering/attachment'
import origChunter from '@hcengineering/chunter'
import origContact from '@hcengineering/contact'
import origNotification from '@hcengineering/notification'
import origPreference from '@hcengineering/preference'

import { activity, attachment, chunter, contact, notification, preference } from '..'

type Ids = Record<string, Record<string, string>>

// The SDK repeats identifiers of the original plugins. If a plugin renames or removes one,
// these tests fail, so the SDK cannot silently drift away from the server model.
const pairs: Array<[string, Ids, Ids]> = [
  ['activity', activity, origActivity],
  ['attachment', attachment, origAttachment],
  ['chunter', chunter, origChunter],
  ['contact', contact, origContact],
  ['notification', notification, origNotification],
  ['preference', preference, origPreference]
]

describe('identifiers match the original plugins', () => {
  for (const [name, sdk, orig] of pairs) {
    for (const [kind, ids] of Object.entries(sdk)) {
      for (const [key, id] of Object.entries(ids)) {
        it(`${name}.${kind}.${key}`, () => {
          expect(id).toBe(`${name}:${kind}:${key}`)
          expect(orig[kind]?.[key]).toBe(id)
        })
      }
    }
  }

  it('covers every SDK plugin', () => {
    const total = pairs.reduce(
      (sum, [, sdk]) => sum + Object.values(sdk).reduce((count, ids) => count + Object.keys(ids).length, 0),
      0
    )
    expect(total).toBeGreaterThan(30)
  })
})
