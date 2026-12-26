// SPDX-License-Identifier: EPL-2.0

import { start } from '../index'

const message = 'SERVER_SECRET must be set to a non-empty value'

afterEach(() => {
  jest.restoreAllMocks()
})

it.each([
  ['missing', undefined],
  ['empty', ''],
  ['whitespace-only', '   ']
])('rejects startup when SERVER_SECRET is %s', async (_name, secret) => {
  const env = { ...process.env }
  if (secret === undefined) delete env.SERVER_SECRET
  else env.SERVER_SECRET = secret
  jest.replaceProperty(process, 'env', env)

  await expect(start()).rejects.toThrow(message)
})

it('exits with an error when the entry point starts without SERVER_SECRET', async () => {
  const env = { ...process.env }
  delete env.SERVER_SECRET
  jest.replaceProperty(process, 'env', env)
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  const exited = new Promise((resolve) => {
    jest.spyOn(process, 'exit').mockImplementation(((code) => {
      resolve(code)
    }) as typeof process.exit)
  })

  await jest.isolateModulesAsync(async () => {
    await import('../__start__')
  })

  expect(await exited).toBe(1)
  expect(log).toHaveBeenCalledWith('Failed to start rating service', expect.objectContaining({ message }))
})
