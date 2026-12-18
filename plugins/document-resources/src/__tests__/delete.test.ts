// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import type { Client, DocumentQuery, Ref } from '@hcengineering/core'
import { type Document } from '@hcengineering/document'
import { getClient, MessageBox } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
import { deleteObjects } from '@hcengineering/view-resources'
import { countSubdocuments, deleteDocument } from '../delete'
import document from '../plugin'

jest.mock('@hcengineering/presentation', () => ({
  getClient: jest.fn(),
  MessageBox: 'MessageBox'
}))

jest.mock('@hcengineering/ui', () => ({
  showPopup: jest.fn()
}))

jest.mock('@hcengineering/view-resources', () => ({
  deleteObjects: jest.fn()
}))

function makeDocument (id: string, parent?: Ref<Document>): Document {
  return {
    _id: id as Ref<Document>,
    _class: document.class.Document,
    parent
  } as unknown as Document
}

describe('countSubdocuments', () => {
  it('counts all descendants once across multiple roots and stops at cycles', async () => {
    const rootA = makeDocument('root-a')
    const rootB = makeDocument('root-b')
    const documents = [
      rootA,
      rootB,
      makeDocument('child-a', rootA._id),
      makeDocument('shared', rootA._id),
      makeDocument('child-b', rootB._id),
      makeDocument('shared', rootB._id),
      makeDocument('grandchild', 'child-a' as Ref<Document>),
      makeDocument('cycle', 'shared' as Ref<Document>),
      makeDocument('shared', 'cycle' as Ref<Document>)
    ]
    const findAll = jest.fn(async (_class: unknown, query: DocumentQuery<Document>) => {
      const parents = (query.parent as { $in: Array<Ref<Document>> }).$in
      return documents.filter((doc) => doc.parent !== undefined && parents.includes(doc.parent))
    })
    const client = { findAll } as unknown as Client

    await expect(countSubdocuments(client, [rootA, rootB, rootA])).resolves.toBe(5)

    expect(findAll.mock.calls.map((call) => call[1])).toEqual([
      { parent: { $in: [rootA._id, rootB._id] } },
      {
        parent: {
          $in: ['child-a', 'shared', 'child-b']
        }
      },
      { parent: { $in: ['grandchild', 'cycle'] } }
    ])
  })

  it('returns zero without querying for an empty selection', async () => {
    const client = { findAll: jest.fn() } as unknown as Client

    await expect(countSubdocuments(client, [])).resolves.toBe(0)
    expect(client.findAll).not.toHaveBeenCalled()
  })

  it('counts descendants without restricting their spaces', async () => {
    const root = makeDocument('root')
    const documents = [
      makeDocument('archived-child', root._id),
      makeDocument('inaccessible-child', root._id),
      makeDocument('archived-grandchild', 'archived-child' as Ref<Document>)
    ]
    const findAll = jest.fn(async (_class: unknown, query: DocumentQuery<Document>) => {
      const parents = (query.parent as { $in: Array<Ref<Document>> }).$in
      return documents.filter((doc) => doc.parent !== undefined && parents.includes(doc.parent))
    })
    const client = { findAll } as unknown as Client

    await expect(countSubdocuments(client, [root])).resolves.toBe(3)
    expect(findAll.mock.calls.map((call) => call[1])).toEqual([
      { parent: { $in: [root._id] } },
      { parent: { $in: ['archived-child', 'inaccessible-child'] } },
      { parent: { $in: ['archived-grandchild'] } }
    ])
  })
})

describe('deleteDocument', () => {
  const root = makeDocument('root')
  const findAll = jest.fn()
  const client = { findAll } as unknown as ReturnType<typeof getClient>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getClient).mockReturnValue(client)
    jest.mocked(deleteObjects).mockResolvedValue(undefined)
    findAll.mockResolvedValue([])
  })

  it('keeps the existing confirmation dialog when there are no subdocuments', async () => {
    await deleteDocument(root, {} as Event)

    expect(showPopup).toHaveBeenCalledWith(
      contact.component.DeleteConfirmationPopup,
      expect.objectContaining({
        object: root,
        skipCheck: false,
        deleteAction: expect.any(Function)
      }),
      undefined
    )
    expect(showPopup).not.toHaveBeenCalledWith(MessageBox, expect.anything())
  })

  it('uses the permission-aware confirmation dialog for the descendant warning', async () => {
    const afterDelete = jest.fn(async () => {})
    findAll.mockResolvedValueOnce([makeDocument('child', root._id)]).mockResolvedValueOnce([])

    await deleteDocument(root, {} as Event, { skipCheck: true, afterDelete })

    expect(showPopup).toHaveBeenCalledWith(
      contact.component.DeleteConfirmationPopup,
      {
        object: root,
        skipCheck: true,
        deleteAction: expect.any(Function),
        confirmation: document.string.DeleteDocumentConfirm,
        confirmationParams: { subdocumentCount: 1 }
      },
      undefined
    )
    expect(showPopup).not.toHaveBeenCalledWith(MessageBox, expect.anything())

    const props = jest.mocked(showPopup).mock.calls[0][1] as { deleteAction: () => Promise<void> }
    await props.deleteAction()

    expect(deleteObjects).toHaveBeenCalledWith(client, [root], true)
    expect(afterDelete).toHaveBeenCalledTimes(1)
  })
})
