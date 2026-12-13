// SPDX-License-Identifier: EPL-2.0
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

it('packages gzip sidecars for hashed JavaScript when the webpack build omits them', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'huly-front-package-'))
  const packageSource = resolve(__dirname, '../..')
  const front = join(scratch, 'pods/front')
  const prod = join(scratch, 'dev/prod')
  const entry = 'bundle.0123456789abcdef0123.js'
  const existing = 'vendor.0123456789abcdef0123.js'
  const source = Buffer.from('const fixture = "webpack bundle";\n'.repeat(512))
  const existingGzip = gzipSync(source, { level: 1 })

  try {
    mkdirSync(front, { recursive: true })
    mkdirSync(join(prod, 'dist'), { recursive: true })
    mkdirSync(join(prod, 'public'), { recursive: true })
    cpSync(join(packageSource, 'package.json'), join(front, 'package.json'))
    const compressor = join(packageSource, 'compress-static.cjs')
    if (existsSync(compressor)) cpSync(compressor, join(front, 'compress-static.cjs'))
    writeFileSync(join(prod, 'dist', entry), source)
    writeFileSync(join(prod, 'dist', existing), source)
    writeFileSync(join(prod, 'dist', `${existing}.gz`), existingGzip)
    writeFileSync(join(prod, 'public', 'offline-retry.js'), source)
    writeFileSync(join(prod, 'public', 'config.json'), '{}')

    const bash = join(packageSource, '../../common/scripts/bash.js')
    execFileSync(process.execPath, [bash, '--script', 'package'], { cwd: front })

    const staged = join(front, 'dist')
    expect(existsSync(join(staged, `${entry}.gz`))).toBe(true)
    expect(gunzipSync(readFileSync(join(staged, `${entry}.gz`)))).toEqual(source)
    expect(readFileSync(join(staged, entry))).toEqual(source)
    expect(readFileSync(join(staged, `${existing}.gz`))).toEqual(existingGzip)
    expect(existsSync(join(staged, 'offline-retry.js.gz'))).toBe(false)
    expect(existsSync(join(staged, 'config.json'))).toBe(false)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
