// SPDX-License-Identifier: EPL-2.0

import { type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import { createRekoniAdapter } from '../rekoni'
import { FullTextIndexPipeline } from '../indexer/indexer'

jest.mock('@hcengineering/server-token', () => ({ generateToken: () => 'synthetic-token' }))

describe('rejected Outlook attachment indexing', () => {
  const originalFetch = global.fetch
  const workspaceId = '123e4567-e89b-42d3-a456-426614174000' as WorkspaceUuid
  const body = Buffer.from('not an Outlook message')

  afterEach(() => {
    global.fetch = originalFetch
  })

  async function indexAttachment (
    response: object,
    failure?: Error
  ): Promise<{ documents: object[], errors: unknown[] }> {
    global.fetch =
      failure === undefined
        ? jest.fn().mockResolvedValue({ json: async () => response })
        : jest.fn().mockRejectedValue(failure)
    const errors: unknown[] = []
    const ctx = {
      with: async (_name: string, _params: object, fn: (ctx: MeasureContext) => Promise<unknown>) => await fn(ctx),
      error: (_message: string, details: unknown) => errors.push(details)
    } as unknown as MeasureContext
    const pipeline = Object.assign(Object.create(FullTextIndexPipeline.prototype), {
      storageAdapter: {
        stat: async () => ({ _id: 'blob-uuid', size: body.length, contentType: 'application/vnd.ms-outlook' }),
        read: async () => [body]
      },
      workspace: { uuid: workspaceId },
      contentAdapter: await createRekoniAdapter('http://rekoni.test')
    }) as FullTextIndexPipeline
    const documents: object[] = []
    const pushQueue = {
      push: async (document: object) => {
        documents.push(document)
      }
    }
    const parentDoc = { id: 'parent', _class: ['parent-class'], space: 'space', attachedTo: 'card' }
    const blobAttachment = {
      id: 'attachment',
      params: { blobId: 'blob-uuid', fileName: 'contact.msg' },
      mimeType: 'application/vnd.ms-outlook',
      created: new Date(0),
      creator: 'creator'
    }
    const processBlob = Reflect.get(pipeline, 'processCommunicationBlob') as (...args: unknown[]) => Promise<void>
    await processBlob.call(pipeline, ctx, pushQueue, parentDoc, blobAttachment)
    return { documents, errors }
  }

  it('queues the filename with empty content for an invalid message', async () => {
    const { documents, errors } = await indexAttachment({
      matched: true,
      content: '',
      code: 'INVALID_DOCUMENT',
      error: {}
    })
    expect(errors).toHaveLength(0)
    expect(documents).toHaveLength(1)
    expect(documents[0]).toMatchObject({
      searchTitle: 'contact.msg',
      searchShortTitle: 'contact.msg',
      fulltextSummary: '\n'
    })
  })

  it('does not queue a document when the extraction service fails', async () => {
    const { documents, errors } = await indexAttachment({ matched: true, content: '', error: {} })
    expect(documents).toHaveLength(0)
    expect(errors).toHaveLength(1)
  })

  it('propagates an unmarked HTTP 400 service failure', async () => {
    const failure = Object.assign(new Error('Service failed'), { code: 400 })
    const { documents, errors } = await indexAttachment({}, failure)
    expect(documents).toHaveLength(0)
    expect(errors).toHaveLength(1)
  })
})
