// SPDX-License-Identifier: EPL-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// bin/format.js runs as a separate process inside a throwaway project, like `rushx format` does. The
// project copies the packaged configuration and links the rig, as every project of the repository does.
// Files of the working tree are never formatted.
const rig = fileURLToPath(new URL('..', import.meta.url))
const formatter = join(rig, 'bin', 'format.js')
const projectTemplate = fileURLToPath(new URL('fixtures/project', import.meta.url))
const alternatingPreload = fileURLToPath(new URL('alternating-preload.cjs', import.meta.url))

function fixture (name) {
  return readFileSync(fileURLToPath(new URL(`fixtures/src/${name}`, import.meta.url)), 'utf8')
}

function createProject (sources) {
  const projectRoot = mkdtempSync(join(realpathSync(tmpdir()), 'platform-rig-format-'))

  for (const name of readdirSync(projectTemplate)) {
    copyFileSync(join(projectTemplate, name), join(projectRoot, name))
  }

  mkdirSync(join(projectRoot, 'src'))
  mkdirSync(join(projectRoot, 'node_modules', '@hcengineering'), { recursive: true })
  // A junction needs no privilege on Windows.
  symlinkSync(rig, join(projectRoot, 'node_modules', '@hcengineering', 'platform-rig'), 'junction')

  for (const [name, content] of Object.entries(sources)) {
    writeFileSync(join(projectRoot, 'src', name), content)
  }

  return projectRoot
}

function removeProject (projectRoot) {
  // Remove the link first, so that the cleanup cannot follow it into the rig.
  rmSync(join(projectRoot, 'node_modules', '@hcengineering', 'platform-rig'), { force: true })
  rmSync(projectRoot, { recursive: true, force: true })
}

function runFormatter (projectRoot, nodeArgs = []) {
  const result = spawnSync(process.execPath, [...nodeArgs, formatter, 'src'], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 180_000
  })

  assert.equal(result.error, undefined, 'the formatter must terminate')

  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

function readSources (projectRoot) {
  const sources = {}

  for (const name of readdirSync(join(projectRoot, 'src')).sort()) {
    sources[name] = readFileSync(join(projectRoot, 'src', name), 'utf8')
  }

  return sources
}

function readCache (projectRoot) {
  return JSON.parse(readFileSync(join(projectRoot, '.format', 'format.json'), 'utf8'))
}

// Every pass reports its ESLint step.
function countPasses (output) {
  return output.split('running eslint').length - 1
}

test('the first output is the stable result', async (t) => {
  const firstProject = createProject({ 'needs-second-pass.ts': fixture('needs-second-pass.ts') })
  t.after(() => removeProject(firstProject))

  const firstRun = runFormatter(firstProject)
  const firstOutput = readSources(firstProject)

  // The independent second call starts from the first output and without a cache.
  const secondProject = createProject(firstOutput)
  t.after(() => removeProject(secondProject))
  const secondRun = runFormatter(secondProject)

  await t.test('the first output equals the output of the independent second call', () => {
    assert.equal(firstRun.status, 0, firstRun.output)
    assert.equal(secondRun.status, 0, secondRun.output)
    assert.equal(readSources(secondProject)['needs-second-pass.ts'], firstOutput['needs-second-pass.ts'])
  })

  await t.test('the first call changes the input and repeats the pass until nothing changes', () => {
    assert.notEqual(firstOutput['needs-second-pass.ts'], fixture('needs-second-pass.ts'))
    assert.match(firstRun.output, /running pass 2 of 3/)
  })

  await t.test('the cache holds the digest of the stable output', () => {
    const file = join(firstProject, 'src', 'needs-second-pass.ts')
    assert.equal(readCache(firstProject)[file], createHash('md5').update(readFileSync(file)).digest('hex'))
  })

  await t.test('the stable output needs a single pass', () => {
    assert.equal(countPasses(secondRun.output), 1, secondRun.output)
  })
})

test('an already stable input needs a single pass', (t) => {
  const project = createProject({ 'stable.ts': fixture('stable.ts') })
  t.after(() => removeProject(project))

  const run = runFormatter(project)

  assert.equal(run.status, 0, run.output)
  assert.equal(countPasses(run.output), 1, run.output)
  assert.equal(readSources(project)['stable.ts'], fixture('stable.ts'))
})

test('a file that keeps changing stops the formatter with an error after three passes', (t) => {
  const project = createProject({ 'alternating.ts': fixture('stable.ts') })
  t.after(() => removeProject(project))

  const run = runFormatter(project, ['--require', alternatingPreload])

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /Formatting did not settle in 3 passes.*src[\\/]alternating\.ts/)
  assert.equal(countPasses(run.output), 3, run.output)
  assert.doesNotMatch(run.output, /Formatting completed successfully/)
  assert.deepEqual(readCache(project), {})
})

test('ESLint errors end the run with an error and an empty cache', (t) => {
  const project = createProject({
    'needs-second-pass.ts': fixture('needs-second-pass.ts'),
    'lint-error.ts': fixture('lint-error.ts')
  })
  t.after(() => removeProject(project))

  const run = runFormatter(project)

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /lint-error\.ts/)
  assert.match(run.output, /no-unused-vars/)
  assert.deepEqual(readCache(project), {})
})

test('Prettier errors end the run with an error and an empty cache', (t) => {
  const project = createProject({ 'prettier-error.ts': fixture('prettier-error.ts') })
  t.after(() => removeProject(project))

  const run = runFormatter(project)

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /Error formatting .*prettier-error\.ts/)
  assert.deepEqual(readCache(project), {})
})
