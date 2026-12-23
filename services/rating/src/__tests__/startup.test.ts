// SPDX-License-Identifier: EPL-2.0

import { spawnSync } from 'child_process'
import { join } from 'path'

it.each([
  ['missing', undefined],
  ['empty', ''],
  ['whitespace-only', '   ']
])('exits with an error when SERVER_SECRET is %s', (_name, secret) => {
  const env = { ...process.env }
  if (secret === undefined) delete env.SERVER_SECRET
  else env.SERVER_SECRET = secret

  const result = spawnSync(
    process.execPath,
    ['-r', 'ts-node/register/transpile-only', join(__dirname, '../__start__.ts')],
    { env, encoding: 'utf8', timeout: 5000 }
  )

  expect(result.error).toBeUndefined()
  expect(result.stderr).toContain('SERVER_SECRET must be set to a non-empty value')
  expect(result.status).toBe(1)
})
