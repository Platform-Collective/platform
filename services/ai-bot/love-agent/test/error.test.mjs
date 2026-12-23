// SPDX-License-Identifier: EPL-2.0
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getSafeErrorDetails } from '../lib/error.js'

test('safe diagnostics omit synthetic credentials and bound causes', () => {
  const port = Object.assign(new Error('listen at 3000'), { code: 'EADDRINUSE' })
  assert.deepEqual(getSafeErrorDetails(port), { name: 'Error', code: 'EADDRINUSE', message: 'Address already in use' })
  const error = Object.assign(new Error('Bearer synthetic-secret accessKey=synthetic-secret'), {
    code: 'ERR_REQUEST synthetic-secret'
  })
  assert.doesNotMatch(JSON.stringify(getSafeErrorDetails(error)), /synthetic-secret/)
  Object.defineProperty(error, 'cause', { get: () => { throw new Error('synthetic-secret') } })
  assert.doesNotThrow(() => getSafeErrorDetails(error))
  let nested = new Error('deep')
  for (let i = 0; i < 100; i++) nested = new Error('deep', { cause: nested })
  assert.ok(JSON.stringify(getSafeErrorDetails(nested)).length < 400)
})
