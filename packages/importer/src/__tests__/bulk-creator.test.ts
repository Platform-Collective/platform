// SPDX-License-Identifier: EPL-2.0

import { type Class, type Doc, type Ref, type Space, type TxOperations, generateId } from '@hcengineering/core'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { type BulkDocument, HttpBulkCreator } from '../importer/bulkCreator'

const SPACE = 'space' as Ref<Space>
const CLASS = 'test:class:Document' as Ref<Class<Doc>>

interface BulkRequest {
  key: string
  body: string
  documents: BulkDocument[]
}

type Answer = (request: BulkRequest, res: ServerResponse) => void

describe('HttpBulkCreator', () => {
  let server: Server
  let endpoint: string
  let requests: BulkRequest[]
  let answers: Answer[]
  // Stored documents by ID, with their space.
  let stored: Map<Ref<Doc>, Ref<Space>>

  const store = ({ documents }: BulkRequest): void => {
    for (const { _id } of documents) {
      if (stored.has(_id)) throw new Error('duplicate document')
      stored.set(_id, SPACE)
    }
  }
  const reply = (res: ServerResponse, status: string): void => {
    res.end(JSON.stringify({ groups: [{ status }] }))
  }
  const acknowledge: Answer = (request, res) => {
    store(request)
    reply(res, 'acknowledged')
  }

  const client = {
    findAll: async (_class: Ref<Class<Doc>>, query: { _id: { $in: Ref<Doc>[] } }) =>
      query._id.$in.filter((_id) => stored.has(_id)).map((_id) => ({ _id, _class, space: stored.get(_id) }))
  } as unknown as TxOperations

  beforeEach(async () => {
    requests = []
    answers = []
    stored = new Map()
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        const { documents } = JSON.parse(body).groups[0]
        const request = { key: String(req.headers['idempotency-key']), body, documents }
        requests.push(request)
        const answer = answers.shift() ?? acknowledge
        answer(request, res)
      })
    })
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Expected TCP address')
    endpoint = `ws://127.0.0.1:${address.port}`
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve()
      })
    })
  })

  function documents (count: number, text = ''): BulkDocument[] {
    return Array.from({ length: count }, () => ({
      _id: generateId(),
      class: CLASS,
      attributes: { title: text } as unknown as BulkDocument['attributes']
    }))
  }

  async function create (items: BulkDocument[], timeoutMs = 5000): Promise<void> {
    await new HttpBulkCreator(client, { endpoint, workspace: 'ws', token: 'token' }, 1, timeoutMs).createDocuments(
      SPACE,
      items
    )
  }

  it('splits by document count and size and keeps the order', async () => {
    const items = [...documents(130), ...documents(3, 'ü'.repeat(60 * 1024))]
    await create(items)
    expect(requests.map(({ documents }) => documents.length)).toEqual([128, 4, 1])
    for (const { body } of requests) expect(Buffer.byteLength(body)).toBeLessThanOrEqual(256 * 1024)
    expect([...stored.keys()]).toEqual(items.map(({ _id }) => _id))
  })

  it('repeats a limited or unavailable request with the same key and body', async () => {
    answers = [
      (_request, res) => {
        res.writeHead(429, { 'Retry-After-ms': '1' }).end('{}')
      },
      (_request, res) => {
        res.writeHead(503).end('{}')
      }
    ]
    await create(documents(2))
    expect(requests).toHaveLength(3)
    expect(new Set(requests.map(({ key, body }) => key + body)).size).toBe(1)
  })

  it('does not create documents twice after a lost response', async () => {
    const items = documents(3)
    answers = [
      (request, res) => {
        store(request)
        res.destroy()
      },
      (_request, res) => {
        reply(res, 'exists')
      }
    ]
    await create(items)
    expect(requests).toHaveLength(2)
    expect(requests[1].key).toBe(requests[0].key)
    expect(stored.size).toBe(3)
  })

  it('sends only the missing documents with a new key after a partial write', async () => {
    const items = documents(3)
    answers = [
      (request, res) => {
        store({ ...request, documents: request.documents.slice(0, 1) })
        reply(res, 'unknown')
      }
    ]
    await create(items)
    expect(requests).toHaveLength(2)
    expect(requests[1].key).not.toBe(requests[0].key)
    expect(requests[1].documents.map(({ _id }) => _id)).toEqual(items.slice(1).map(({ _id }) => _id))
    expect(stored.size).toBe(3)
  })

  it.each(['forbidden', 'invalid'])('stops when the server reports %s', async (status) => {
    answers = [
      (_request, res) => {
        reply(res, status)
      }
    ]
    await expect(create(documents(1))).rejects.toThrow(status)
    expect(requests).toHaveLength(1)
  })

  it('stops when the server has no bulk endpoint', async () => {
    answers = [
      (_request, res) => {
        res.writeHead(404).end()
      }
    ]
    await expect(create(documents(1))).rejects.toThrow('does not support bulk create')
    expect(requests).toHaveLength(1)
  })

  it('stops when an ID belongs to a document of another space', async () => {
    const items = documents(1)
    stored.set(items[0]._id, 'other' as Ref<Space>)
    answers = [
      (_request, res) => {
        reply(res, 'exists')
      }
    ]
    await expect(create(items)).rejects.toThrow('already used')
  })

  it('gives up when documents stay missing', async () => {
    answers = Array.from({ length: 5 }, (): Answer => {
      return (_request, res) => {
        reply(res, 'unknown')
      }
    })
    await expect(create(documents(2))).rejects.toThrow('2 documents are missing')
    expect(requests).toHaveLength(5)
  })
})
