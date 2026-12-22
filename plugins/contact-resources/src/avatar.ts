// SPDX-License-Identifier: EPL-2.0

import { Analytics } from '@hcengineering/analytics'
import { type AvatarInfo, AvatarType } from '@hcengineering/contact'
import type { Class, Data, Doc, Ref, TxOperations } from '@hcengineering/core'

import contact from './plugin'

type DocWithAvatar = Doc & { avatar?: string | null }

interface AvatarEditor {
  createAvatar: () => Promise<Data<AvatarInfo>>
  removeAvatar: (avatar: string) => Promise<void>
}

/**
 * Stores the avatar chosen in the editor. The previous file is deleted only if the server then finds no
 * document that uses it. In doubt the file is kept: an unused file is harmless, a missing picture is not.
 */
export async function replaceAvatar (client: TxOperations, doc: DocWithAvatar, editor: AvatarEditor): Promise<void> {
  const previous = doc.avatar
  const avatar = await editor.createAvatar()
  if (previous != null && avatar.avatarType !== AvatarType.IMAGE) {
    // Only image avatars use the file. An undefined value would leave the reference in the document.
    avatar.avatar = null
  }
  await client.diffUpdate(doc, avatar)

  if (previous == null || doc.avatar === previous) return
  try {
    if (!(await isAvatarUsed(client, doc._class, previous))) {
      await editor.removeAvatar(previous)
    }
  } catch (err: any) {
    Analytics.handleError(err)
  }
}

/**
 * Also finds the edited document itself if its update was not stored: the client reports a failed write to
 * the user but does not throw. The paged query reads from the server without the live query cache and,
 * unlike findAll, throws if it fails.
 */
async function isAvatarUsed (client: TxOperations, _class: Ref<Class<Doc>>, avatar: string): Promise<boolean> {
  // Contacts can share a file after an incomplete merge
  const isContact = client.getHierarchy().isDerived(_class, contact.class.Contact)
  const owners: Ref<Class<DocWithAvatar>> = isContact ? contact.class.Contact : _class
  const { docs } = await client.findAllPage(owners, { avatar }, { limit: 1 })
  return docs.length > 0
}
