// SPDX-License-Identifier: EPL-2.0

const readSecret = (): string => require('./config').default.ServerSecret

describe('startup token configuration', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      ACCOUNTS_URL: 'http://localhost',
      MONGO_URL: 'fixture',
      FIRST_NAME: 'Test',
      LAST_NAME: 'Bot'
    })
    jest.resetModules()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['whitespace', '   ']
  ])('rejects a %s SERVER_SECRET', (_case, value) => {
    if (value === undefined) delete process.env.SERVER_SECRET
    else process.env.SERVER_SECRET = value

    expect(readSecret).toThrow('SERVER_SECRET must be set to a non-empty value')
  })

  it('preserves a configured value', () => {
    process.env.SERVER_SECRET = ' fixture '
    expect(readSecret()).toBe(' fixture ')
  })
})
