// SPDX-License-Identifier: EPL-2.0

import { resolveObjectURL } from 'node:buffer'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { calculateContentSha256, MAX_HASHED_UPLOAD_SIZE } from '../file'

jest.mock('../filetypes', () => ({}))

const mockTerminate = jest.fn()
const mockPostMessage = jest.fn()
let runWorker: boolean

class TestWorker {
  onmessage?: (event: { data: unknown }) => void
  onerror?: (event: { message: string }) => void

  constructor (private readonly url: string) {}

  postMessage (data: { file: Blob }): void {
    mockPostMessage(data)
    if (!runWorker) return
    const workerSource = resolveObjectURL(this.url)
    if (workerSource === undefined) throw new Error('Missing worker source')
    void workerSource
      .text()
      .then((source) => {
        const self = {
          onmessage: (_event: { data: { file: Blob } }): void => {},
          postMessage: (data: unknown): void => this.onmessage?.({ data }),
          close: (): void => {}
        }
        runInNewContext(source, { self })
        self.onmessage({ data })
      })
      .catch((error: unknown) => this.onerror?.({ message: String(error) }))
  }

  terminate (): void {
    mockTerminate()
  }
}

const workerProperty = Object.getOwnPropertyDescriptor(globalThis, 'Worker')

beforeEach(() => {
  runWorker = true
  mockTerminate.mockClear()
  mockPostMessage.mockClear()
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
})

afterAll(() => {
  if (workerProperty === undefined) Reflect.deleteProperty(globalThis, 'Worker')
  else Object.defineProperty(globalThis, 'Worker', workerProperty)
})

test('reuses a digest for the same file and compares bytes independently of file names', async () => {
  const file = new File(['one'], 'same.txt')
  const sameBytes = new File(['one'], 'renamed.txt')
  const sameName = new File(['two'], 'same.txt')
  const read = jest.spyOn(file, 'arrayBuffer')

  const digest = await calculateContentSha256(file)

  expect(digest).toBe(createHash('sha256').update('one').digest('hex'))
  expect(await calculateContentSha256(sameBytes)).toBe(digest)
  expect(await calculateContentSha256(sameName)).not.toBe(digest)
  expect(await calculateContentSha256(file)).toBe(digest)
  expect(read).toHaveBeenCalledTimes(1)
})

test('hashes a large file in a worker and terminates canceled work without caching it', async () => {
  const block = new Uint8Array(1024 * 1024).fill(17)
  const file = new File([...Array<Uint8Array<ArrayBuffer>>(32).fill(block), new Uint8Array(65).fill(1)], 'large.bin')
  expect(file.size).toBeGreaterThan(MAX_HASHED_UPLOAD_SIZE)
  const read = jest.spyOn(file, 'arrayBuffer')
  const controller = new AbortController()

  runWorker = false
  const pending = calculateContentSha256(file, controller.signal)
  expect(mockPostMessage).toHaveBeenCalledTimes(1)
  controller.abort()

  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(mockTerminate).toHaveBeenCalledTimes(1)

  runWorker = true
  const expected = createHash('sha256')
  for (let count = 0; count < 32; count++) expected.update(block)
  expected.update(new Uint8Array(65).fill(1))
  await expect(calculateContentSha256(file)).resolves.toBe(expected.digest('hex'))
  expect(read).not.toHaveBeenCalled()
  expect(mockTerminate).toHaveBeenCalledTimes(2)
})
