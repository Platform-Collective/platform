// SPDX-License-Identifier: EPL-2.0

import { Analytics } from '@hcengineering/analytics'
import contact from '@hcengineering/contact'
import type { Client, Ref } from '@hcengineering/core'
import { type Document } from '@hcengineering/document'
import { getClient, MessageBox } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
import view from '@hcengineering/view'
import { deleteObjects } from '@hcengineering/view-resources'
import document from './plugin'

export interface DeleteDocumentProps {
  skipCheck?: boolean
  afterDelete?: () => Promise<void>
}

export async function countSubdocuments (client: Client, documents: Document[]): Promise<number> {
  const seen = new Set<Ref<Document>>(documents.map((doc) => doc._id))
  let parents = Array.from(seen)
  let count = 0

  while (parents.length > 0) {
    const children = await client.findAll(document.class.Document, { parent: { $in: parents } })
    const nextParents: Array<Ref<Document>> = []

    for (const child of children) {
      if (seen.has(child._id)) continue
      seen.add(child._id)
      nextParents.push(child._id)
      count++
    }

    parents = nextParents
  }

  return count
}

export async function deleteDocument (
  object: Document | Document[],
  _evt: Event,
  props?: DeleteDocumentProps
): Promise<void> {
  const client = getClient()
  const objects = Array.isArray(object) ? object : [object]
  const subdocumentCount = await countSubdocuments(client, objects)
  const skipCheck = props?.skipCheck ?? false
  const deleteAction = async (): Promise<void> => {
    try {
      await deleteObjects(client, objects, skipCheck)
      await props?.afterDelete?.()
    } catch (err) {
      Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
    }
  }

  if (subdocumentCount === 0) {
    showPopup(
      contact.component.DeleteConfirmationPopup,
      {
        object,
        skipCheck,
        deleteAction
      },
      undefined
    )
    return
  }

  showPopup(MessageBox, {
    label: view.string.DeleteObject,
    message: document.string.DeleteDocumentConfirm,
    params: { count: objects.length, subdocumentCount },
    action: deleteAction
  })
}
