// SPDX-License-Identifier: EPL-2.0

describe('process service startup configuration', () => {
  const originalSecret = process.env.SECRET

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.SECRET
    } else {
      process.env.SECRET = originalSecret
    }
    jest.resetModules()
  })

  it('rejects a missing or blank token secret before startup', () => {
    delete process.env.SECRET
    expect(() => require('./config')).toThrow('SECRET must be set to a non-empty value')
    jest.resetModules()
    process.env.SECRET = '   '
    expect(() => require('./config')).toThrow('SECRET must be set to a non-empty value')
  })

  it('accepts a configured token secret', () => {
    process.env.SECRET = 'test-secret'
    expect(require('./config').default.Secret).toBe('test-secret')
  })
})
