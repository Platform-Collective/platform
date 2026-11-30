import { BatchError } from '@hcengineering/server-core'
import type { Request } from 'express'

export function retrieveJson (req: Request): Promise<any> {
  const body: Uint8Array[] = []
  return new Promise((resolve, reject) => {
    req
      .on('data', (chunk: Uint8Array) => {
        body.push(chunk)
      })
      .on('error', (err) => {
        reject(err)
      })
      .on('end', () => {
        // on end of data, perform necessary action
        try {
          const data = JSON.parse(Buffer.concat(body).toString())
          resolve(data)
        } catch (err: any) {
          reject(err)
        }
      })
  })
}

/** Read an uncompressed JSON body without retaining bytes beyond the limit. */
export async function readLimitedJson (req: Request, limit: number, signal: AbortSignal): Promise<unknown> {
  if (signal.aborted) throw new BatchError('budgetExceeded')
  const length = req.headers['content-length']
  if (length !== undefined && Number(length) > limit) throw new BatchError('tooLarge')

  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0

    function cleanup (): void {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      signal.removeEventListener('abort', onAbort)
    }

    function onError (err: unknown): void {
      cleanup()
      reject(err)
    }

    function onAbort (): void {
      onError(new BatchError('budgetExceeded'))
    }

    function onData (chunk: Buffer): void {
      bytes += chunk.length
      if (bytes > limit) {
        onError(new BatchError('tooLarge'))
      } else {
        chunks.push(chunk)
      }
    }

    function onEnd (): void {
      cleanup()
      try {
        const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes))
        resolve(JSON.parse(body))
      } catch {
        reject(new BatchError('invalidBatch'))
      }
    }

    signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', onError).on('end', onEnd).on('data', onData)
  })
}
