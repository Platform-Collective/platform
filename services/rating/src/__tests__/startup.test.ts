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

it('exits with an error when startup is rejected', async () => {
  const error = new Error(message)
  jest.doMock('../index', () => ({ start: jest.fn().mockRejectedValue(error) }))
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  const exited = new Promise((resolve) => {
    jest.spyOn(process, 'exit').mockImplementation(((code) => {
      resolve(code)
    }) as typeof process.exit)
  })

  await import('../__start__')

  expect(await exited).toBe(1)
  expect(log).toHaveBeenCalledWith('Failed to start rating service', error)
})
