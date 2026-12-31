// SPDX-License-Identifier: EPL-2.0
const { existsSync, readdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { gzipSync } = require('node:zlib')

const dist = process.argv[2]
for (const entry of readdirSync(dist, { withFileTypes: true })) {
  // Packaged Webpack chunks live at the root of dist and carry a content hash.
  if (!entry.isFile() || !/\.[a-f0-9]{20}\.js$/.test(entry.name)) continue
  const path = join(dist, entry.name)
  const sidecar = `${path}.gz`
  if (existsSync(sidecar)) continue

  const source = readFileSync(path)
  if (source.length < 1024) continue
  const compressed = gzipSync(source)
  if (compressed.length < source.length * 0.8) writeFileSync(sidecar, compressed)
}
