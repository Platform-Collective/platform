// SPDX-License-Identifier: EPL-2.0

const readSecret = (): string => require('./config').config().Secret

describe('startup token configuration', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      ACCOUNTS_URL: 'http://localhost',
      ACCOUNTS_DB_URL: 'fixture',
      DB_URL: 'fixture',
      STORAGE: 'fixture',
      WORKSPACE_STORAGE: 'fixture'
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
  ])('rejects a %s SECRET', (_case, value) => {
    if (value === undefined) delete process.env.SECRET
    else process.env.SECRET = value

    expect(readSecret).toThrow('SECRET must be set to a non-empty value')
  })

  it('preserves a configured value', () => {
    process.env.SECRET = ' fixture '
    expect(readSecret()).toBe(' fixture ')
  })
})
