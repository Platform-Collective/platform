// SPDX-License-Identifier: EPL-2.0

jest.mock('@hcengineering/core', () => ({
  concatLink: (base: string, path: string) => base + path,
  pickPrimarySocialId: () => ({ _id: 'email:import@example.test' }),
  TxOperations: jest.fn()
}))
jest.mock('@hcengineering/platform', () => ({ setMetadata: jest.fn() }))
jest.mock('@hcengineering/server-client', () => ({
  __esModule: true,
  default: { metadata: { Endpoint: 'endpoint' } },
  createClient: jest.fn(),
  getAccountClient: jest.fn()
}))
jest.mock('@hcengineering/importer', () => ({
  describeImportError: (error: Error) => error.message,
  sanitizeLogText: (text: string) => text,
  FrontFileUploader: jest.fn(),
  HulyFormatImporter: jest.fn()
}))
jest.mock('js-yaml', () => ({}))
jest.mock('mammoth', () => ({}))
jest.mock('commander', () => {
  const commander = jest.requireActual('commander')
  return { ...commander, program: new commander.Command() }
})

test('the executable reports a failed asynchronous import and closes the connection', async () => {
  const originalArgv = process.argv
  const originalExitCode = process.exitCode
  const originalFront = process.env.FRONT_URL
  const close = jest.fn().mockResolvedValue(undefined)
  const importFolder = jest.fn().mockRejectedValue(new Error('Invalid issue status'))
  jest.requireMock('@hcengineering/importer').HulyFormatImporter.mockImplementation(() => ({ importFolder }))
  jest.requireMock('@hcengineering/server-client').createClient.mockResolvedValue({ close })
  jest.requireMock('@hcengineering/server-client').getAccountClient.mockReturnValue({
    getSocialIds: async () => [],
    getUserWorkspaces: async () => [{ url: 'example' }],
    selectWorkspace: async () => ({ endpoint: 'wss://example.test', token: 'test-token', workspace: 'example' })
  })
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ACCOUNTS_URL: 'https://accounts.example.test' }))
  jest.spyOn(console, 'log').mockImplementation(() => {})
  const report = jest.spyOn(console, 'error').mockImplementation(() => {})
  process.argv = ['node', 'import-tool', 'import', 'input', '--workspace', 'example', '--token', 'test-token']
  process.env.FRONT_URL = 'https://front.example.test'
  try {
    await import('../__start')
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(importFolder).toHaveBeenCalledWith('input')
    expect(jest.requireMock('@hcengineering/importer').HulyFormatImporter.mock.calls[0][4]).toEqual({
      failOnAttachmentErrors: true
    })
    expect(close).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith('Invalid issue status')
    expect(process.exitCode).toBe(1)
  } finally {
    process.argv = originalArgv
    process.exitCode = originalExitCode
    if (originalFront === undefined) delete process.env.FRONT_URL
    else process.env.FRONT_URL = originalFront
    jest.restoreAllMocks()
  }
})
