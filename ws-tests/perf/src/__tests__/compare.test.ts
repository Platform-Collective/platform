// SPDX-License-Identifier: EPL-2.0

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

const cli = join(__dirname, '..', 'compare.js')

let dir: string
let history: string
let output: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'perf-compare-'))
  history = join(dir, 'history.json')
  output = join(dir, 'github-output')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function run (...args: string[]): { status: number | null, stdout: string, stderr: string } {
  const current = join(dir, 'benchmark.json')
  writeFileSync(current, JSON.stringify([{ name: 'm', unit: 'ms', value: 10 }]))
  const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_OUTPUT: output }
  // Keep report links and workflow warnings out of the output when the tests run in Actions.
  delete env.GITHUB_ACTIONS
  delete env.GITHUB_SERVER_URL
  delete env.GITHUB_REPOSITORY
  return spawnSync(process.execPath, [cli, '--current', current, '--history', history, ...args], {
    encoding: 'utf8',
    env
  })
}

/** Run IDs are deliberately not ordered like run numbers. */
function runId (runNumber: number): string {
  return `id-${1000 - runNumber}`
}

/** Returns true if the workflow would save the history cache. */
function save (runNumber: number, ...args: string[]): boolean {
  rmSync(output, { force: true })
  const id = runId(runNumber)
  const res = run('--save', '--run-id', id, '--run-number', String(runNumber), '--sha', 'abc', ...args)
  assert.equal(res.status, 0, res.stderr)
  return existsSync(output) && readFileSync(output, 'utf8').includes('appended=true')
}

function baseline (...args: string[]): string | undefined {
  const res = run(...args)
  assert.equal(res.status, 0, res.stderr)
  return /Baseline: nightly run (\S+)/.exec(res.stdout)?.[1]
}

function nightlyBaseline (runNumber: number): string | undefined {
  return baseline('--run-id', runId(runNumber), '--run-number', String(runNumber))
}

function savedRuns (): number[] {
  return JSON.parse(readFileSync(history, 'utf8')).entries.map((entry: { runNumber: number }) => entry.runNumber)
}

void test('a late nightly retry does not move the baseline backwards', () => {
  save(100)
  save(102)

  // 101 failed before saving and is retried after 102.
  assert.equal(nightlyBaseline(101), runId(100))
  assert.equal(save(101), true)

  assert.equal(nightlyBaseline(103), runId(102))
  assert.equal(baseline('--run-id', 'pr'), runId(102))
})

void test('the baseline does not depend on the order of entries', () => {
  const entries = [100, 102, 101].map((n) => ({
    runId: runId(n),
    runNumber: n,
    sha: 'abc',
    date: '2026-12-01T00:00:00.000Z',
    metrics: [{ name: 'm', unit: 'ms', value: 10 }]
  }))
  writeFileSync(history, JSON.stringify({ version: 2, entries }))
  assert.equal(nightlyBaseline(103), runId(102))
  assert.equal(baseline('--run-id', 'pr'), runId(102))
})

void test('a retry of a saved nightly keeps one entry and skips itself as the baseline', () => {
  save(100)
  save(101)
  assert.equal(nightlyBaseline(101), runId(100))
  assert.equal(save(101), false)
  assert.deepEqual(savedRuns(), [100, 101])
})

void test('a late retry does not evict newer nightlies', () => {
  save(100)
  save(102)
  save(103)
  assert.equal(save(101, '--max-entries', '3'), true)
  assert.deepEqual(savedRuns(), [101, 102, 103])
  assert.equal(save(99, '--max-entries', '3'), false)
  assert.deepEqual(savedRuns(), [101, 102, 103])
})

void test('there is no baseline when the history has only newer nightlies', () => {
  save(102)
  assert.equal(nightlyBaseline(101), undefined)
})

void test('--save requires a valid run number', () => {
  assert.notEqual(run('--save', '--run-id', 'x', '--sha', 'abc').status, 0)
  assert.notEqual(run('--save', '--run-id', 'x', '--sha', 'abc', '--run-number', '1.5').status, 0)
  assert.equal(existsSync(history), false)
})
