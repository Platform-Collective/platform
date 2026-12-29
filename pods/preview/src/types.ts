//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'

export interface PreviewFile {
  filePath: string
  mimeType: string
  // Image dimensions, when known
  width?: number
  height?: number
}

export interface ThumbnailPreviewMetadata {
  width?: number
  height?: number
  blurhash?: string
}

export interface PreviewMetadata {
  thumbnail?: ThumbnailPreviewMetadata
}

export interface PreviewProvider {
  // When true the provider limits its own concurrency,
  // so the service must not hold a shared limiter slot while calling it.
  readonly selfLimited?: boolean

  supports: (contentType: string) => boolean

  metadata: (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    contentType: string
  ) => Promise<PreviewMetadata>

  image: (ctx: MeasureContext, workspace: WorkspaceUuid, name: string, contentType: string) => Promise<PreviewFile>

  // Blobs larger than this size (in bytes) are too expensive to generate a preview for
  readonly maxBlobSize?: number

  // Cheap low resolution preview stored inside of the blob itself, if any.
  // Unlike `image` it must not require downloading and converting the whole blob.
  embeddedThumbnail?: (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    contentType: string,
    size: number
  ) => Promise<PreviewFile | undefined>
}
