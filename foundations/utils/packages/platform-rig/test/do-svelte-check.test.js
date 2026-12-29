// SPDX-License-Identifier: EPL-2.0

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')

const runner = join(__dirname, '../bin/do-svelte-check.js')

function runCheck(t, source, args = []) {
  const cwd = mkdtempSync(join(tmpdir(), 'platform-rig-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  if (source !== undefined) {
    writeFileSync(join(cwd, 'svelte-check'), '#!/bin/sh\nulimit -c 0\nexec "$CHECK_NODE" -e "$CHECK_SOURCE"\n', {
      mode: 0o755
    })
  }
  const result = spawnSync(process.execPath, [runner, ...args], {
    cwd,
    env: { ...process.env, PATH: cwd, CHECK_NODE: process.execPath, CHECK_SOURCE: source ?? '' },
    encoding: 'utf8',
    timeout: 5000
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  return result
}

const posixOnly = { skip: process.platform === 'win32' }

for (const [signal, args] of [
  ['SIGKILL', []],
  ['SIGABRT', ['--console']]
]) {
  test(`fails when svelte-check receives ${signal}`, posixOnly, (t) => {
    const { status, stderr, stdout } = runCheck(t, `process.kill(process.pid, '${signal}')`, args)
    assert.equal(status, 1)
    assert.match(stderr, new RegExp(signal))
    assert.doesNotMatch(stdout, /No errors found/)
  })
}

test('fails when svelte-check cannot start', posixOnly, (t) => {
  const { status, stderr, stdout } = runCheck(t, undefined, ['--console'])
  assert.equal(status, 1)
  assert.match(stderr, /Failed to start svelte-check:.*ENOENT/)
  assert.doesNotMatch(stdout, /No errors found/)
})

test('reports success after svelte-check completes', posixOnly, (t) => {
  const { status, stdout } = runCheck(t, 'process.exitCode = 0', ['--console'])
  assert.equal(status, 0)
  assert.match(stdout, /No errors found/)
})

test('preserves the exit code and diagnostic of a failed check', posixOnly, (t) => {
  const source = `
    console.log('Component.svelte:1\\nError: Invalid property\\n====================================')
    process.exitCode = 7
  `
  const { status, stdout } = runCheck(t, source)
  assert.equal(status, 7)
  assert.match(stdout, /Invalid property/)
})
