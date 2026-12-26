// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import {
  type Client,
  type DocumentQuery,
  type FindOptions,
  type PersonId,
  type Ref,
  shouldShowArchived
} from '@hcengineering/core'
import type { Document, Teamspace } from '@hcengineering/document'
import { setPlatformStatus, unknownError } from '@hcengineering/platform'
import { getClient, MessageBox } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
import { deleteObjects } from '@hcengineering/view-resources'
import { countSubdocuments, deleteDocument } from '../delete'
import document from '../plugin'

jest.mock('@hcengineering/presentation', () => ({
  getClient: jest.fn(),
  MessageBox: 'MessageBox'
}))

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  setPlatformStatus: jest.fn()
}))

jest.mock('@hcengineering/ui', () => ({
  showPopup: jest.fn()
}))

jest.mock('@hcengineering/view-resources', () => ({
  deleteObjects: jest.fn()
}))

function makeDocument (id: string, parent = document.ids.NoParent): Document {
  return {
    _id: id as Ref<Document>,
    _class: document.class.Document,
    space: 'teamspace' as Ref<Teamspace>,
    modifiedOn: 0,
    modifiedBy: 'test-user' as PersonId,
    title: id,
    content: null,
    rank: '',
    parent
  }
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

  it('loads only the identifiers', async () => {
    const findAll = jest.fn().mockResolvedValue([])

    await countSubdocuments({ findAll } as unknown as Client, [makeDocument('root')])

    expect(findAll).toHaveBeenCalledWith(
      document.class.Document,
      { parent: { $in: ['root'] } },
      { showArchived: true, projection: { _id: 1 } }
    )
  })

  it('returns zero without querying for an empty selection', async () => {
    const client = { findAll: jest.fn() } as unknown as Client

    await expect(countSubdocuments(client, [])).resolves.toBe(0)
    expect(client.findAll).not.toHaveBeenCalled()
  })

  it('counts descendants without restricting their spaces', async () => {
    const root = makeDocument('root')
    const documents = [
      makeDocument('child-a', root._id),
      makeDocument('child-b', root._id),
      makeDocument('grandchild', 'child-a' as Ref<Document>)
    ]
    const findAll = jest.fn(async (_class: unknown, query: DocumentQuery<Document>) => {
      const parents = (query.parent as { $in: Array<Ref<Document>> }).$in
      return documents.filter((doc) => doc.parent !== undefined && parents.includes(doc.parent))
    })
    const client = { findAll } as unknown as Client

    await expect(countSubdocuments(client, [root])).resolves.toBe(3)
    expect(findAll.mock.calls.map((call) => call[1])).toEqual([
      { parent: { $in: [root._id] } },
      { parent: { $in: ['child-a', 'child-b'] } },
      { parent: { $in: ['grandchild'] } }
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
    await deleteDocument(root, new Event('click'))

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

  it('warns when the only descendants are in an accessible archived space', async () => {
    const child = makeDocument('child', root._id)
    const archivedDocuments = [child, makeDocument('grandchild', child._id)]
    findAll.mockImplementation(
      async (_class: Ref<Document>, query: DocumentQuery<Document>, options?: FindOptions<Document>) => {
        const parents = (query.parent as { $in: Array<Ref<Document>> }).$in
        return shouldShowArchived(query, options)
          ? archivedDocuments.filter((doc) => doc.parent !== undefined && parents.includes(doc.parent))
          : []
      }
    )

    await deleteDocument(root, new Event('click'))

    expect(showPopup).toHaveBeenCalledWith(
      contact.component.DeleteConfirmationPopup,
      expect.objectContaining({
        skipCheck: false,
        confirmation: document.string.DeleteDocumentConfirm,
        confirmationParams: { subdocumentCount: 2 }
      }),
      undefined
    )
  })

  it('reports a failed subdocument lookup and does not offer the deletion', async () => {
    const failure = new Error('connection lost')
    findAll.mockRejectedValue(failure)

    await expect(deleteDocument(root, new Event('click'))).resolves.toBeUndefined()

    expect(setPlatformStatus).toHaveBeenCalledTimes(1)
    expect(setPlatformStatus).toHaveBeenCalledWith(unknownError(failure))
    expect(showPopup).not.toHaveBeenCalled()
    expect(deleteObjects).not.toHaveBeenCalled()
  })

  it('ignores a document added to the selection while the subdocuments are counted', async () => {
    const added = makeDocument('added')
    const selection = [root]
    let release = (): void => {}
    findAll.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return []
    })

    const deletion = deleteDocument(selection, new Event('click'))
    selection.push(added)
    release()
    await deletion

    const props = jest.mocked(showPopup).mock.calls[0][1] as { object: Document[], deleteAction: () => Promise<void> }
    expect(props.object).toEqual([root])
    await props.deleteAction()
    expect(deleteObjects).toHaveBeenCalledWith(client, [root], false)
  })

  it('hands the descendant warning and delete action to the permission-aware dialog', async () => {
    const afterDelete = jest.fn(async () => {})
    findAll.mockResolvedValueOnce([makeDocument('child', root._id)]).mockResolvedValueOnce([])

    await deleteDocument(root, new Event('click'), { afterDelete })

    expect(showPopup).toHaveBeenCalledWith(
      contact.component.DeleteConfirmationPopup,
      {
        object: root,
        skipCheck: false,
        deleteAction: expect.any(Function),
        confirmation: document.string.DeleteDocumentConfirm,
        confirmationParams: { subdocumentCount: 1 }
      },
      undefined
    )
    expect(showPopup).not.toHaveBeenCalledWith(MessageBox, expect.anything())

    const props = jest.mocked(showPopup).mock.calls[0][1] as { deleteAction: () => Promise<void> }
    await props.deleteAction()

    expect(deleteObjects).toHaveBeenCalledWith(client, [root], false)
    expect(afterDelete).toHaveBeenCalledTimes(1)
  })
})
