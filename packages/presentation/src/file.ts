//
// Copyright © 2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { type Blob as PlatformBlob, concatLink, type Ref, type WorkspaceUuid } from '@hcengineering/core'
import { getMetadata } from '@hcengineering/platform'
import { type FileStorage, createFileStorage as createStorageClient } from '@hcengineering/storage-client'
import { v4 as uuid } from 'uuid'

import plugin from './plugin'
import { getFileMetadata } from './filetypes'

export function getCurrentWorkspaceUuid (): WorkspaceUuid {
  const workspaceUuid = getMetadata(plugin.metadata.WorkspaceUuid) ?? ''
  return workspaceUuid as WorkspaceUuid
}

function getToken (): string {
  return getMetadata(plugin.metadata.Token) ?? ''
}

/** @public */
export function generateFileId (): string {
  return uuid()
}

/** @public */
export function createFileStorage (uploadUrl: string, datalakeUrl?: string, hulylakeUrl?: string): FileStorage {
  return createStorageClient({ uploadUrl, datalakeUrl, hulylakeUrl })
}

/** @public */
export function getFileStorage (): FileStorage {
  const storage = getMetadata(plugin.metadata.FileStorage)
  if (storage === undefined) {
    throw new Error('Missing file storage metadata')
  }

  return storage
}

/** @public */
export function getPlatformFileId (url: string): string | undefined {
  if (!url.startsWith('platform://platform/files/workspace/?')) {
    return undefined
  }

  return new URL(url).searchParams.get('file') || undefined
}

/** @public */
export function getFileUrl (file: string, filename?: string): string {
  file = getPlatformFileId(file) ?? file
  if (file.includes('://')) {
    return file
  }

  const workspace = getCurrentWorkspaceUuid()

  const storage = getFileStorage()
  return storage.getFileUrl(workspace, file, filename)
}

/**
 * Fixed blob key of the workspace logo, addressable by workspace uuid alone.
 * @public
 */
export const workspaceLogoBlobId = 'logo' as Ref<PlatformBlob>

/**
 * Workspace logo URL for any workspace the signed-in account is a member of: the preview service
 * checks the membership by the account session cookie. 404 if there is no logo.
 * @public
 */
export function getWorkspaceAvatarUrl (workspaceUuid: WorkspaceUuid): string | undefined {
  const previewUrl = getMetadata(plugin.metadata.PreviewUrl) ?? ''
  // Without a preview service there is nothing to serve logos of other workspaces.
  if (previewUrl === '') return undefined
  return concatLink(
    previewUrl,
    `/image/fit=cover,width=64,height=64,dpr=2/${encodeURIComponent(workspaceUuid)}/${workspaceLogoBlobId}`
  )
}

/**
 * Error thrown by registered upload guards (see {@link setUploadGuard}) when the
 * current workspace is not allowed to upload new files (e.g. plan limit reached
 * and grace period expired). Caller code should handle this distinct from generic
 * upload failures and surface a user-friendly message + upgrade CTA.
 *
 * @public
 */
export class UploadRestrictedError extends Error {
  constructor (
    public readonly reason: string,
    message?: string
  ) {
    super(message ?? reason)
    this.name = 'UploadRestrictedError'
  }
}

/** @public */
export type UploadGuard = (file: File) => Promise<void> | void

let uploadGuard: UploadGuard | undefined

/**
 * Register a synchronous/async guard called before every {@link uploadFile}.
 * Throw an {@link UploadRestrictedError} from the guard to block the upload.
 * Pass `undefined` to clear the guard.
 *
 * The guard lives in `presentation` to keep upload restriction concerns out of
 * every individual call site, and to avoid a dependency from `presentation` to
 * higher-level plugins (billing-resources) — DI inversion via a setter.
 *
 * @public
 */
export function setUploadGuard (guard: UploadGuard | undefined): void {
  uploadGuard = guard
}

/** @public */
// Content types the browser commonly fails to detect, resolved by file extension instead.
const extensionContentTypes: Record<string, string> = {
  log: 'text/plain',
  txt: 'text/plain',
  text: 'text/plain',
  ini: 'text/plain',
  conf: 'text/plain',
  cfg: 'text/plain',
  env: 'text/plain',
  properties: 'text/plain',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  json: 'application/json',
  md: 'text/markdown',
  csv: 'text/csv',
  xml: 'text/xml'
}

/**
 * Resolves a usable content type for a file, falling back to its extension when the
 * browser-provided type is missing or the generic application/octet-stream.
 * @public
 */
export function getContentType (name: string, type: string): string {
  if (type !== '' && type !== 'application/octet-stream') {
    return type
  }
  const ext = name.split('.').pop()?.toLowerCase()
  if (ext !== undefined && extensionContentTypes[ext] !== undefined) {
    return extensionContentTypes[ext]
  }
  return type
}

const contentSha256 = new WeakMap<Blob, string>()

/**
 * Files above this size are hashed incrementally instead of being read completely into memory.
 * @public
 */
export const MAX_HASHED_UPLOAD_SIZE = 32 * 1024 * 1024

async function calculateLargeContentSha256Sync (file: Blob, signal?: AbortSignal): Promise<string> {
  const chunkSize = 1024 * 1024
  const roundConstants = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
    0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
    0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
    0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2
  ])
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const words = new Uint32Array(64)
  const block = new Uint8Array(64)
  let buffered = 0

  // The worker serializes this function. Method names survive esbuild's keepNames
  // without calls to a naming helper outside the serialized function.
  const operations = {
    rotateRight (value: number, bits: number): number {
      return (value >>> bits) | (value << (32 - bits))
    },

    compress (): void {
      for (let index = 0; index < 16; index++) {
        const offset = index * 4
        words[index] = (block[offset] << 24) | (block[offset + 1] << 16) | (block[offset + 2] << 8) | block[offset + 3]
      }
      for (let index = 16; index < 64; index++) {
        const previous = words[index - 15]
        const current = words[index - 2]
        const sigma0 = operations.rotateRight(previous, 7) ^ operations.rotateRight(previous, 18) ^ (previous >>> 3)
        const sigma1 = operations.rotateRight(current, 17) ^ operations.rotateRight(current, 19) ^ (current >>> 10)
        words[index] = (words[index - 16] + sigma0 + words[index - 7] + sigma1) >>> 0
      }

      let a = state[0]
      let b = state[1]
      let c = state[2]
      let d = state[3]
      let e = state[4]
      let f = state[5]
      let g = state[6]
      let h = state[7]
      for (let index = 0; index < 64; index++) {
        const sum1 = operations.rotateRight(e, 6) ^ operations.rotateRight(e, 11) ^ operations.rotateRight(e, 25)
        const choice = (e & f) ^ (~e & g)
        const temporary1 = (h + sum1 + choice + roundConstants[index] + words[index]) >>> 0
        const sum0 = operations.rotateRight(a, 2) ^ operations.rotateRight(a, 13) ^ operations.rotateRight(a, 22)
        const majority = (a & b) ^ (a & c) ^ (b & c)
        const temporary2 = (sum0 + majority) >>> 0
        h = g
        g = f
        f = e
        e = (d + temporary1) >>> 0
        d = c
        c = b
        b = a
        a = (temporary1 + temporary2) >>> 0
      }
      state[0] = (state[0] + a) >>> 0
      state[1] = (state[1] + b) >>> 0
      state[2] = (state[2] + c) >>> 0
      state[3] = (state[3] + d) >>> 0
      state[4] = (state[4] + e) >>> 0
      state[5] = (state[5] + f) >>> 0
      state[6] = (state[6] + g) >>> 0
      state[7] = (state[7] + h) >>> 0
    },

    update (bytes: Uint8Array): void {
      let position = 0
      while (position < bytes.length) {
        const length = Math.min(block.length - buffered, bytes.length - position)
        block.set(bytes.subarray(position, position + length), buffered)
        buffered += length
        position += length
        if (buffered === block.length) {
          operations.compress()
          buffered = 0
        }
      }
    }
  }

  for (let offset = 0; offset < file.size; offset += chunkSize) {
    signal?.throwIfAborted()
    const bytes = await file.slice(offset, Math.min(offset + chunkSize, file.size)).arrayBuffer()
    signal?.throwIfAborted()
    operations.update(new Uint8Array(bytes))
  }
  signal?.throwIfAborted()
  const padding = new Uint8Array(buffered < 56 ? 56 - buffered : 120 - buffered)
  padding[0] = 0x80
  operations.update(padding)
  const view = new DataView(block.buffer)
  view.setUint32(56, Math.floor(file.size / 0x20000000), false)
  view.setUint32(60, (file.size * 8) >>> 0, false)
  operations.compress()

  return Array.from(state, (word) => word.toString(16).padStart(8, '0')).join('')
}

interface ContentSha256WorkerResult {
  sha256?: string
  error?: string
}

function contentSha256WorkerSource (): string {
  return `
    const calculate = ${calculateLargeContentSha256Sync.toString()};
    self.onmessage = ({ data }) => {
      void calculate(data.file).then(
        (sha256) => {
          self.postMessage({ sha256 });
          self.close();
        },
        (error) => {
          self.postMessage({ error: error instanceof Error ? error.message : String(error) });
          self.close();
        }
      );
    };
  `
}

async function calculateLargeContentSha256 (file: Blob, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  if (typeof Worker === 'undefined') return await calculateLargeContentSha256Sync(file, signal)

  const url = URL.createObjectURL(new Blob([contentSha256WorkerSource()], { type: 'text/javascript' }))
  let worker: Worker | undefined
  let onAbort: (() => void) | undefined
  try {
    const activeWorker = new Worker(url)
    worker = activeWorker
    return await new Promise<string>((resolve, reject) => {
      onAbort = () => {
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      activeWorker.onmessage = (event: MessageEvent<ContentSha256WorkerResult>) => {
        if (event.data.sha256 !== undefined) resolve(event.data.sha256)
        else reject(new Error(event.data.error ?? 'Content hash worker failed'))
      }
      activeWorker.onerror = (event) => {
        reject(new Error(event.message))
      }
      activeWorker.onmessageerror = () => {
        reject(new Error('Content hash worker returned an unreadable result'))
      }
      activeWorker.postMessage({ file })
    })
  } finally {
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort)
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}

/**
 * SHA-256 of the content as lower-case hex, or undefined when it cannot be computed here.
 * @public
 */
export async function calculateContentSha256 (file: Blob, signal?: AbortSignal): Promise<string | undefined> {
  try {
    signal?.throwIfAborted()
    const cached = contentSha256.get(file)
    if (cached !== undefined) return cached
    const subtle = globalThis.crypto?.subtle
    if (subtle === undefined) return undefined
    let sha256: string
    if (file.size > MAX_HASHED_UPLOAD_SIZE) {
      sha256 = await calculateLargeContentSha256(file, signal)
    } else {
      const bytes = await file.arrayBuffer()
      signal?.throwIfAborted()
      const digest = await subtle.digest('SHA-256', bytes)
      signal?.throwIfAborted()
      sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    }
    contentSha256.set(file, sha256)
    return sha256
  } catch (error) {
    if (signal?.aborted === true) throw error
    return undefined
  }
}

/** @public */
export async function uploadFile (
  file: File,
  uuid?: Ref<PlatformBlob>
): Promise<{ uuid: Ref<PlatformBlob>, metadata: Record<string, any> }> {
  if (uploadGuard !== undefined) {
    await uploadGuard(file)
  }

  uuid ??= generateFileId() as Ref<PlatformBlob>

  const token = getToken()
  const workspace = getCurrentWorkspaceUuid()

  const original = file
  const contentType = getContentType(file.name, file.type)
  if (contentType !== file.type) {
    file = new File([file], file.name, { type: contentType, lastModified: file.lastModified })
  }

  const storage = getFileStorage()
  await storage.uploadFile(token, workspace, uuid, file)

  const metadata = { ...((await getFileMetadata(file, uuid)) ?? {}) }
  const sha256 = await calculateContentSha256(original)
  if (sha256 !== undefined) metadata.sha256 = sha256

  return { uuid, metadata }
}

/** @public */
export async function deleteFile (file: string): Promise<void> {
  const token = getToken()
  const workspace = getCurrentWorkspaceUuid()

  const storage = getFileStorage()
  await storage.deleteFile(token, workspace, file)
}

export async function getJsonOrEmpty<T = any> (file: string, name: string): Promise<T | undefined> {
  try {
    const fileUrl = getFileUrl(file, name)
    const resp = await fetch(fileUrl)
    return (await resp.json()) as T
  } catch {
    return undefined
  }
}
