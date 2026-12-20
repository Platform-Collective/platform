// SPDX-License-Identifier: EPL-2.0

const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')

const directory = mkdtempSync(join(tmpdir(), 'message-actions-browser-'))
const bundle = join(directory, 'fixture.js')

function run (args, env = process.env) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', env })
  if (result.status !== 0) {
    throw new Error(`Browser test command failed with status ${result.status ?? result.signal ?? 'unknown'}`)
  }
}

try {
  run([resolve(__dirname, 'build.cjs'), bundle])
  run(
    [
      resolve(__dirname, '../node_modules/@playwright/test/cli.js'),
      'test',
      '-c',
      resolve(__dirname, 'playwright.config.ts')
    ],
    { ...process.env, MESSAGE_ACTIONS_BROWSER_BUNDLE: bundle }
  )
} finally {
  rmSync(directory, { recursive: true, force: true })
}
