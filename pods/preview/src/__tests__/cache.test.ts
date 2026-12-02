// SPDX-License-Identifier: EPL-2.0

import { MeasureMetricsContext } from '@hcengineering/core'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

import { createCache } from '../cache'

it('keeps thumbnail validators paired with bytes for distinct cache keys', async () => {
  const root = await mkdtemp(join(tmpdir(), 'preview-cache-test-'))
  const cache = createCache(new MeasureMetricsContext('preview-cache-test', {}), {
    enabled: true,
    cachePath: join(root, 'cache'),
    cacheSize: 1024,
    gcInterval: undefined
  })
  try {
    const firstPath = join(root, 'first')
    const secondPath = join(root, 'second')
    await writeFile(firstPath, 'first thumbnail')
    await writeFile(secondPath, 'second thumbnail')

    const first = await cache.put('workspace/blob.1', { filePath: firstPath, mimeType: 'image/png', etag: '"first"' })
    const second = await cache.put('workspace/blob_1', { filePath: secondPath, mimeType: 'image/png', etag: '"second"' })

    expect(cache.get('workspace/blob.1')).toEqual(first)
    expect(await readFile(first.filePath, 'utf8')).toBe('first thumbnail')
    expect(cache.get('workspace/blob_1')).toEqual(second)
    expect(await readFile(second.filePath, 'utf8')).toBe('second thumbnail')
  } finally {
    await cache.close()
    await rm(root, { force: true, recursive: true })
  }
})
