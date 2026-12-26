// SPDX-License-Identifier: EPL-2.0

import {
  type Class,
  concatLink,
  type Data,
  type Doc,
  generateId,
  groupByArray,
  type Ref,
  type Space,
  type TxOperations
} from '@hcengineering/core'

const MAX_DOCUMENTS = 128
// Below the limit of the endpoint (256 KiB), which leaves room for the wrapping of the group.
const MAX_BYTES = 255 * 1024
const MAX_ROUNDS = 5
const MAX_REQUESTS = 5

export interface BulkDocument<T extends Doc = Doc> {
  // The importer chooses the ID, so that a repeated request cannot create the document twice.
  _id: Ref<T>
  class: Ref<Class<T>>
  attributes: Data<T>
}

/** Creates many documents of one space, in the given order. */
export interface BulkCreator {
  createDocuments: (space: Ref<Space>, documents: BulkDocument[]) => Promise<void>
}

export interface BulkEndpoint {
  // Address of the transactor, as returned for the workspace.
  endpoint: string
  workspace: string
  token: string
}

function splitDocuments (documents: BulkDocument[]): BulkDocument[][] {
  const batches: BulkDocument[][] = []
  let batch: BulkDocument[] = []
  let bytes = 0
  for (const item of documents) {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1
    if (batch.length > 0 && (batch.length === MAX_DOCUMENTS || bytes + size > MAX_BYTES)) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(item)
    bytes += size
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}

/** Creates documents through `POST /api/v1/bulk-write`. */
export class HttpBulkCreator implements BulkCreator {
  constructor (
    private readonly client: TxOperations,
    private readonly target: BulkEndpoint,
    private readonly retryDelayMs = 1000,
    private readonly timeoutMs = 60_000
  ) {}

  async createDocuments (space: Ref<Space>, documents: BulkDocument[]): Promise<void> {
    for (const batch of splitDocuments(documents)) {
      await this.createBatch(space, batch)
    }
  }

  private async createBatch (space: Ref<Space>, batch: BulkDocument[]): Promise<void> {
    let missing = batch
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const status = await this.submit(space, missing)
      if (status === 'acknowledged') return
      if (status === 'forbidden' || status === 'invalid') {
        throw new Error(`Bulk create was rejected as ${status} in space ${space}`)
      }
      // The result is uncertain, or an earlier request already created documents. Send only what is missing.
      missing = await this.findMissing(space, missing)
      if (missing.length === 0) return
      await this.delay(this.retryDelayMs)
    }
    throw new Error(`Bulk create did not complete, ${missing.length} documents are missing in space ${space}`)
  }

  /** Sends one group. A repeat within this call uses the same key and body. */
  private async submit (space: Ref<Space>, documents: BulkDocument[]): Promise<string> {
    const { endpoint, workspace, token } = this.target
    const url = concatLink(endpoint.replace(/^ws/, 'http'), `/api/v1/bulk-write/${workspace}`)
    const key = generateId()
    const body = JSON.stringify({ groups: [{ space, documents }] })
    for (let request = 0; request < MAX_REQUESTS; request++) {
      let wait = this.retryDelayMs
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body,
          signal: AbortSignal.timeout(this.timeoutMs)
        })
        if (response.ok) {
          const result = (await response.json()) as { groups: Array<{ status: string }> }
          return result.groups[0].status
        }
        await response.body?.cancel()
        if (response.status === 404) throw new BulkCreateError('The server does not support bulk create')
        if (response.status !== 429 && response.status < 500) {
          throw new BulkCreateError(`Bulk create failed with HTTP status ${response.status}`)
        }
        const retryAfter = Number(response.headers.get('Retry-After-ms') ?? NaN)
        if (Number.isFinite(retryAfter) && retryAfter > 0) wait = retryAfter
      } catch (err: unknown) {
        // A lost connection or a timeout does not tell whether the server created the documents.
        if (err instanceof BulkCreateError) throw err
      }
      await this.delay(wait)
    }
    return 'unknown'
  }

  private async findMissing (space: Ref<Space>, documents: BulkDocument[]): Promise<BulkDocument[]> {
    const stored = new Set<Ref<Doc>>()
    for (const [_class, items] of groupByArray(documents, (item) => item.class)) {
      const found = await this.client.findAll(_class, { _id: { $in: items.map((item) => item._id) } })
      for (const doc of found) {
        if (doc.space !== space) throw new Error(`Document ID ${doc._id} is already used in another space`)
        stored.add(doc._id)
      }
    }
    return documents.filter((item) => !stored.has(item._id))
  }

  private async delay (ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }
}

class BulkCreateError extends Error {}
