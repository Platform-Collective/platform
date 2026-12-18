// SPDX-License-Identifier: EPL-2.0
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('tool bundle command', () => {
  it('uses the define option understood by the shared bundler for both version values', () => {
    const { scripts } = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'))
    expect(scripts.bundle.split(/\s+/)).toEqual(
      expect.arrayContaining(['--define=MODEL_VERSION', '--define=GIT_REVISION'])
    )
  })
})
