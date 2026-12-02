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
    const second = await cache.put('workspace/blob_1', {
      filePath: secondPath,
      mimeType: 'image/png',
      etag: '"second"'
    })

    expect(cache.get('workspace/blob.1')).toEqual(first)
    expect(await readFile(first.filePath, 'utf8')).toBe('first thumbnail')
    expect(cache.get('workspace/blob_1')).toEqual(second)
    expect(await readFile(second.filePath, 'utf8')).toBe('second thumbnail')
  } finally {
    await cache.close()
    await rm(root, { force: true, recursive: true })
  }
})

it('reclaims abandoned cache files when the preview cache is recreated', async () => {
  const root = await mkdtemp(join(tmpdir(), 'preview-cache-test-'))
  const ctx = new MeasureMetricsContext('preview-cache-test', {})
  const options = { enabled: true, cachePath: join(root, 'cache'), cacheSize: 1024, gcInterval: undefined }
  const cache = createCache(ctx, options)
  let restarted: ReturnType<typeof createCache> | undefined
  try {
    const sourcePath = join(root, 'source')
    const unrelatedPath = join(options.cachePath, 'unrelated')
    await writeFile(sourcePath, 'thumbnail')
    await writeFile(unrelatedPath, 'preserve this file')
    const cached = await cache.put('workspace/blob', { filePath: sourcePath, mimeType: 'image/png' })

    // Simulate an earlier process that exited before its cache could close.
    restarted = createCache(ctx, options)
    await expect(readFile(cached.filePath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(unrelatedPath, 'utf8')).toBe('preserve this file')
    expect(restarted.get('workspace/blob')).toBeUndefined()
  } finally {
    await restarted?.close()
    await cache.close()
    await rm(root, { force: true, recursive: true })
  }
})

it('leaves files the cache cannot retain in their temporary location', async () => {
  const root = await mkdtemp(join(tmpdir(), 'preview-cache-test-'))
  const cache = createCache(new MeasureMetricsContext('preview-cache-test', {}), {
    enabled: true,
    cachePath: join(root, 'cache'),
    cacheSize: 2,
    gcInterval: undefined
  })
  try {
    for (const [key, contents] of [['oversized', 'thumbnail'], ['empty', '']]) {
      const filePath = join(root, key)
      await writeFile(filePath, contents)
      const result = await cache.put(key, { filePath, mimeType: 'image/png' })

      expect(result.filePath).toBe(filePath)
      expect(cache.get(key)).toBeUndefined()
    }
  } finally {
    await cache.close()
    await rm(root, { force: true, recursive: true })
  }
})
