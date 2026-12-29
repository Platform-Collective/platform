// SPDX-License-Identifier: EPL-2.0

import { Analytics } from '@hcengineering/analytics'
import contact from '@hcengineering/contact'
import type { Client, Ref } from '@hcengineering/core'
import { type Document } from '@hcengineering/document'
import { setPlatformStatus, unknownError } from '@hcengineering/platform'
import { getClient } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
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
    const children = await client.findAll(
      document.class.Document,
      { parent: { $in: parents } },
      { showArchived: true, projection: { _id: 1 } }
    )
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
  // The caller may pass the live selection. Count, confirm and delete the same documents even if it changes.
  const target = Array.isArray(object) ? [...object] : object
  const objects = Array.isArray(target) ? target : [target]
  let subdocumentCount: number
  try {
    subdocumentCount = await countSubdocuments(client, objects)
  } catch (err) {
    // Without the count the warning could be missing, so report the failure and do not offer the deletion.
    await setPlatformStatus(unknownError(err))
    return
  }
  const skipCheck = props?.skipCheck ?? false
  const deleteAction = async (): Promise<void> => {
    try {
      await deleteObjects(client, objects, skipCheck)
      await props?.afterDelete?.()
    } catch (err) {
      Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
    }
  }

  showPopup(
    contact.component.DeleteConfirmationPopup,
    {
      object: target,
      skipCheck,
      deleteAction,
      confirmation: subdocumentCount > 0 ? document.string.DeleteDocumentConfirm : undefined,
      confirmationParams: { subdocumentCount }
    },
    undefined
  )
}
