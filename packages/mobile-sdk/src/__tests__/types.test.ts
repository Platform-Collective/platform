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

import type * as OrigActivity from '@hcengineering/activity'
import type * as OrigAttachment from '@hcengineering/attachment'
import type * as OrigChunter from '@hcengineering/chunter'
import type * as OrigContact from '@hcengineering/contact'
import type * as OrigNotification from '@hcengineering/notification'
import type * as OrigPreference from '@hcengineering/preference'

import type * as Sdk from '..'

// Compile-time checks: the build (and `tsc`) fails when an SDK type stops matching the
// plugin type it mirrors. `Writes` is the default: the SDK type has exactly the fields of
// the original, with the same ones required. `Reads` is for the types the SDK keeps as a
// subset on purpose: a document of the original type can be read as the SDK type.

type Reads<Orig, Mirror> = Orig extends Mirror ? true : false
type RequiredKeys<T> = { [K in keyof T]-?: Record<string, never> extends Pick<T, K> ? never : K }[keyof T]
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Writes<Orig, Mirror> =
  Reads<Orig, Mirror> extends true
    ? Same<keyof Orig, keyof Mirror> extends true
      ? Same<RequiredKeys<Orig>, RequiredKeys<Mirror>>
      : false
    : false

function assert<T extends true> (): T | undefined {
  return undefined
}

describe('types match the original plugins', () => {
  it('compiles', () => {
    // preference
    assert<Writes<OrigPreference.Preference, Sdk.Preference>>()

    // contact
    assert<Writes<OrigContact.AvatarInfo, Sdk.AvatarInfo>>()
    assert<Writes<OrigContact.Contact, Sdk.Contact>>()
    assert<Writes<OrigContact.Person, Sdk.Person>>()
    assert<Writes<OrigContact.Employee, Sdk.Employee>>()
    assert<Writes<OrigContact.PersonSpace, Sdk.PersonSpace>>()
    assert<Writes<OrigContact.SocialIdentity, Sdk.SocialIdentity>>()
    assert<Reads<`${OrigContact.AvatarType}`, `${Sdk.AvatarType}`>>()
    assert<Reads<`${Sdk.AvatarType}`, `${OrigContact.AvatarType}`>>()

    // activity
    assert<Writes<OrigActivity.ActivityMessage, Sdk.ActivityMessage>>()
    assert<Writes<OrigActivity.ActivityInfoMessage, Sdk.ActivityInfoMessage>>()
    assert<Writes<OrigActivity.DocUpdateMessage, Sdk.DocUpdateMessage>>()
    assert<Writes<OrigActivity.ActivityReference, Sdk.ActivityReference>>()
    assert<Writes<OrigActivity.Reaction, Sdk.Reaction>>()
    assert<Writes<OrigActivity.SavedMessage, Sdk.SavedMessage>>()

    // attachment
    assert<Writes<OrigAttachment.Attachment, Sdk.Attachment>>()
    assert<Writes<OrigAttachment.SavedAttachments, Sdk.SavedAttachments>>()

    // chunter
    assert<Writes<OrigChunter.ChunterSpace, Sdk.ChunterSpace>>()
    assert<Writes<OrigChunter.Channel, Sdk.Channel>>()
    assert<Writes<OrigChunter.DirectMessage, Sdk.DirectMessage>>()
    assert<Writes<OrigChunter.ChatMessage, Sdk.ChatMessage>>()
    assert<Writes<OrigChunter.ThreadMessage, Sdk.ThreadMessage>>()

    // notification
    assert<Writes<OrigNotification.NotificationGroup, Sdk.NotificationGroup>>()
    // Subsets on purpose: only the fields a client needs.
    assert<Reads<OrigNotification.NotificationType, Sdk.NotificationType>>()
    assert<Reads<OrigNotification.NotificationProvider, Sdk.NotificationProvider>>()
    assert<Writes<OrigNotification.NotificationProviderSetting, Sdk.NotificationProviderSetting>>()
    assert<Writes<OrigNotification.NotificationTypeSetting, Sdk.NotificationTypeSetting>>()
    assert<Writes<OrigNotification.DocNotifyContext, Sdk.DocNotifyContext>>()
    assert<Writes<OrigNotification.InboxNotification, Sdk.InboxNotification>>()
    assert<Writes<OrigNotification.ActivityInboxNotification, Sdk.ActivityInboxNotification>>()
    assert<Writes<OrigNotification.CommonInboxNotification, Sdk.CommonInboxNotification>>()
    assert<Writes<OrigNotification.MentionInboxNotification, Sdk.MentionInboxNotification>>()
    assert<Writes<OrigNotification.ReactionInboxNotification, Sdk.ReactionInboxNotification>>()

    expect(true).toBe(true)
  })
})
