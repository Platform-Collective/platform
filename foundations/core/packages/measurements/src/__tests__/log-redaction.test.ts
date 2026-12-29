//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { consoleLogger } from '../context'
import {
  getSafeErrorDetails,
  logReplacer,
  redactUrl,
  safeHttpLogFormat,
  safeLogStringify,
  sanitizeForLog,
  sanitizeLogFields
} from '../log-redaction'

const SECRET = 'Bearer SECRET-VALUE'
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl'

interface HttpClientError extends Error {
  config?: { headers: Record<string, string> }
  response?: { status: number, data: string }
  code?: string
}

describe('logReplacer', () => {
  it.each([
    'token',
    'Authorization',
    'cookie',
    'set-cookie',
    'password',
    'idToken',
    'id_token',
    'refreshToken',
    'clientSecret',
    'client_secret',
    'x-api-key',
    'xApiKey',
    'apiKey',
    'privateKey',
    'jwt',
    'sessionToken',
    'workspaceToken',
    'credentials',
    'OpenAIKey',
    'pwd',
    'passphrase'
  ])('masks value of %s', (key) => {
    expect(logReplacer(key, 'value')).toBe('[REDACTED]')
  })

  it.each(['tokenCount', 'maxTokens', 'workspace', 'email', 'secretKind'])('keeps value of %s', (key) => {
    expect(logReplacer(key, 'value')).toBe('value')
  })

  it('keeps empty values and boolean flags', () => {
    expect(logReplacer('token', '')).toBe('')
    expect(logReplacer('token', undefined)).toBeUndefined()
    expect(logReplacer('hasPassword', true)).toBe(true)
  })

  it('does not mask the root value', () => {
    expect(logReplacer('', 'value')).toBe('value')
  })

  it.each([
    ['postgresql://root:pa55@db:26257/x?sslmode=disable', 'postgresql://root:[REDACTED]@db:26257/x?sslmode=disable'],
    ['postgresql://root:p@55@db/x', 'postgresql://root:[REDACTED]@db/x'],
    ['postgresql://root:p/a#s?5@db/x', 'postgresql://root:[REDACTED]@db/x'],
    ['postgresql://root:123/ss@db/x', 'postgresql://root:[REDACTED]@db/x'],
    ['https://user:12345@host/x', 'https://[REDACTED]@host/x'],
    ['a://u:p1@h1,b://u:p2@h2', 'a://u:[REDACTED]@h1,b://u:[REDACTED]@h2'],
    ['minio|minio:9000?accessKey=AK&secretKey=SK', 'minio|minio:9000?accessKey=[REDACTED]&secretKey=[REDACTED]'],
    ['https://h/a?refresh_token=T&x=1', 'https://h/a?refresh_token=[REDACTED]&x=1'],
    ['redis://:pa55@cache:6379', 'redis://:[REDACTED]@cache:6379'],
    ['mongodb://u:pa55@h1:27017,h2:27017/db', 'mongodb://u:[REDACTED]@h1:27017,h2:27017/db'],
    ['postgres://db/x?user=u&password=pa55&ssl=true', 'postgres://db/x?user=u&password=[REDACTED]&ssl=true'],
    ['failed: a://u:p1@h/x and b://u:p2@h/y', 'failed: a://u:[REDACTED]@h/x and b://u:[REDACTED]@h/y']
  ])('masks secrets in URL %s', (url, expected) => {
    expect(logReplacer('dbUrl', url)).toBe(expected)
  })

  it.each([
    'http://localhost:3000/path',
    'http://host:8080/users/a@b.c',
    'http://host:8080?email=a@b.c',
    'http://[::1]:8080/users/a@b.c',
    'https://h/a?tokenCount=1&key=k',
    'user:name@example.com'
  ])('keeps %s without password unchanged', (url) => {
    expect(logReplacer('url', url)).toBe(url)
  })

  it.each(['url', 'message'])('masks a token in user info of web URLs logged as %s', (key) => {
    expect(logReplacer(key, 'https://TOKEN@host/repo')).toBe('https://[REDACTED]@host/repo')
    expect(logReplacer(key, 'https://TOKEN:x-oauth-basic@host/repo')).toBe('https://[REDACTED]@host/repo')
  })

  it('masks a user name without a password under URL-like keys', () => {
    expect(logReplacer('url', 'amqp://TOKEN@host/x')).toBe('amqp://[REDACTED]@host/x')
  })

  it('masks URL passwords in error message and stack', () => {
    const printed = safeLogStringify({ err: new Error('connect postgresql://root:pa55@db/x') })
    expect(printed).not.toContain('pa55')
    expect(printed).toContain('postgresql://root:[REDACTED]@db/x')
  })

  it('masks the input of an invalid URL error', () => {
    const error = Object.assign(new TypeError('Invalid URL'), {
      code: 'ERR_INVALID_URL',
      input: 'postgresql://root:pa/55@db/x'
    })
    expect(JSON.parse(safeLogStringify({ error }) ?? '').error).toMatchObject({
      code: 'ERR_INVALID_URL',
      input: 'postgresql://root:[REDACTED]@db/x'
    })
  })

  it('drops request and response details from HTTP client errors', () => {
    const err: HttpClientError = new Error('Request failed')
    err.config = { headers: { authorization: SECRET } }
    err.response = { status: 401, data: SECRET }
    err.code = 'ERR_BAD_REQUEST'

    const printed = JSON.stringify(logReplacer('', err), logReplacer)
    expect(printed).not.toContain('SECRET-VALUE')
    expect(JSON.parse(printed)).toMatchObject({
      message: 'Request failed',
      code: 'ERR_BAD_REQUEST',
      responseStatus: 401
    })
  })

  it('redacts string values of URL-like keys', () => {
    expect(logReplacer('url', '/a?token=abc')).toBe('/a?token=[REDACTED]')
    expect(logReplacer('redirectUri', 'https://u:p@host/cb')).toBe('https://[REDACTED]@host/cb')
    expect(logReplacer('href', '/plain')).toBe('/plain')
  })
})

describe('safeLogStringify', () => {
  it('masks nested sensitive keys', () => {
    const printed = safeLogStringify({ user: 'u1', headers: { Authorization: SECRET } })
    expect(printed).not.toContain('SECRET-VALUE')
    expect(printed).toContain('u1')
  })

  it('masks value by its field key', () => {
    expect(safeLogStringify(SECRET, 'token')).toBe('"[REDACTED]"')
  })

  it('replaces circular references without exposing secrets', () => {
    const req: Record<string, unknown> = { headers: { authorization: SECRET } }
    req.self = req
    const printed = safeLogStringify({ req })
    expect(printed).not.toContain('SECRET-VALUE')
    expect(printed).toContain('[Circular]')
  })

  it('replaces circular references through errors', () => {
    const err: any = new Error('x')
    err.self = err
    const printed = safeLogStringify({ err })
    expect(printed).not.toBe('"[UNSERIALIZABLE]"')
    expect(JSON.parse(printed ?? '')).toMatchObject({ err: { message: 'x', self: '[Circular]' } })

    const e1: any = new Error('e1')
    const e2: any = new Error('e2')
    e1.other = e2
    e2.other = e1
    expect(JSON.parse(safeLogStringify(e1) ?? '')).toMatchObject({
      message: 'e1',
      other: { message: 'e2', other: '[Circular]' }
    })
  })

  it('keeps sanitized error cause', () => {
    const cause: HttpClientError = new Error('inner')
    cause.config = { headers: { authorization: SECRET } }
    const err = new Error('outer', { cause })
    const printed = safeLogStringify({ err })
    expect(printed).not.toContain('SECRET-VALUE')
    expect(JSON.parse(printed ?? '')).toMatchObject({ err: { message: 'outer', cause: { message: 'inner' } } })
  })

  it('replaces binary values with a placeholder', () => {
    // Behaves like Node's Buffer: `toJSON` expands every byte before the replacer sees the value
    class BufferLike extends Uint8Array {
      toJSON (): { type: string, data: number[] } {
        return { type: 'Buffer', data: Array.from(this) }
      }
    }
    expect(JSON.parse(safeLogStringify({ buf: new BufferLike(3), arr: new Uint8Array(5) }) ?? '')).toEqual({
      buf: '[binary 3 bytes]',
      arr: '[binary 5 bytes]'
    })
    expect(sanitizeForLog(new BufferLike(1024))).toBe('[binary 1024 bytes]')
    expect(safeLogStringify(new BufferLike(3), 'token')).toBe('"[REDACTED]"')
  })

  it('keeps repeated non-circular references', () => {
    const shared = { id: 'shared' }
    expect(JSON.parse(safeLogStringify({ a: shared, b: shared }) ?? '')).toEqual({ a: shared, b: shared })
  })

  it('converts BigInt to string', () => {
    expect(JSON.parse(safeLogStringify({ n: BigInt(10), password: 'p' }) ?? '')).toEqual({
      n: '10',
      password: '[REDACTED]'
    })
  })

  it('does not throw on values that fail to serialize', () => {
    const broken = {
      get value (): string {
        throw new Error('getter failed')
      }
    }
    expect(safeLogStringify(broken)).toBe('"[UNSERIALIZABLE]"')
  })
})

describe('sanitizeForLog', () => {
  it('returns primitives as is', () => {
    expect(sanitizeForLog('value')).toBe('value')
    expect(sanitizeForLog(42)).toBe(42)
    expect(sanitizeForLog(undefined)).toBeUndefined()
  })

  it('never returns the original circular object', () => {
    const req: Record<string, unknown> = { headers: { authorization: SECRET } }
    req.self = req
    const sanitized = sanitizeForLog(req)
    expect(sanitized).not.toBe(req)
    expect(JSON.stringify(sanitized)).not.toContain('SECRET-VALUE')
  })
})

describe('sanitizeLogFields', () => {
  it('sanitizes every field by its key', () => {
    expect(sanitizeLogFields({ token: SECRET, nested: { secret: SECRET }, count: 1 })).toEqual({
      token: '[REDACTED]',
      nested: { secret: '[REDACTED]' },
      count: 1
    })
  })

  it('returns an empty object for undefined fields', () => {
    expect(sanitizeLogFields(undefined)).toEqual({})
  })
})

describe('redactUrl', () => {
  it('masks sensitive query parameters regardless of case and encoding', () => {
    expect(redactUrl('/api?Token=abc&workspace=w&invite%49d=123&code=c')).toBe(
      '/api?Token=[REDACTED]&workspace=w&invite%49d=[REDACTED]&code=[REDACTED]'
    )
  })

  it('masks JWT-like query values and path segments', () => {
    expect(redactUrl(`/api?t=${JWT}`)).toBe('/api?t=[REDACTED]')
    expect(redactUrl(`/files/${JWT}/blob?x=1`)).toBe('/files/[REDACTED]/blob?x=1')
  })

  it('masks query parameters matched by sensitive key suffix and presigned URL signatures', () => {
    expect(redactUrl('/a?accessToken=1&authToken=2&workspaceToken=3&page=4')).toBe(
      '/a?accessToken=[REDACTED]&authToken=[REDACTED]&workspaceToken=[REDACTED]&page=4'
    )
    expect(
      redactUrl('https://s3/b/k?X-Amz-Credential=c&X-Amz-Signature=s&X-Amz-Security-Token=t&X-Amz-Expires=60&sig=x')
    ).toBe(
      'https://s3/b/k?X-Amz-Credential=[REDACTED]&X-Amz-Signature=[REDACTED]&X-Amz-Security-Token=[REDACTED]&X-Amz-Expires=60&sig=[REDACTED]'
    )
  })

  it('masks user info in absolute URLs', () => {
    expect(redactUrl('https://user:password@host/path?x=1')).toBe('https://[REDACTED]@host/path?x=1')
    expect(redactUrl('postgres://u:p@ss@db:5432/name')).toBe('postgres://u:[REDACTED]@db:5432/name')
    expect(redactUrl('postgres://u:p w@db/name')).toBe('postgres://[REDACTED]@db/name')
    expect(redactUrl('https://host/path?email=a@b.c')).toBe('https://host/path?email=a@b.c')
  })

  it('keeps URLs without credentials unchanged', () => {
    expect(redactUrl('/files/blob-id?workspace=w')).toBe('/files/blob-id?workspace=w')
    expect(redactUrl(undefined)).toBe('')
  })
})

describe('assignment value boundaries', () => {
  it('masks every printable nonspace ASCII character within unquoted and quoted values', () => {
    for (let code = 33; code <= 126; code++) {
      const character = String.fromCharCode(code)
      for (const quote of ['', "'", '"']) {
        const escaped = quote === '' ? character : character.replace(/\\/g, '\\\\').replace(quote, `\\${quote}`)
        const value = `${quote}abc${escaped}def${quote}`
        for (const input of [`password=${value}`, `password:${value}`, `Error: password=${value}`]) {
          expect(JSON.stringify(getSafeErrorDetails(input))).not.toContain('def')
        }
      }
    }
  })

  it('masks an unterminated quoted value through the end', () => {
    expect(JSON.stringify(getSafeErrorDetails('password="abc def'))).not.toContain('def')
    expect(JSON.stringify(getSafeErrorDetails("password='abc def"))).not.toContain('def')
  })
})

describe('getSafeErrorDetails', () => {
  it('distinguishes port and storage failures using safe diagnostic fields', () => {
    const port = Object.assign(new Error('listen at 3000'), { code: 'EADDRINUSE' })
    const storage = Object.assign(new Error('accessKey=synthetic-secret'), { code: 'ERR_STORAGE_CONFIG' })
    expect(getSafeErrorDetails(port)).toEqual({ name: 'Error', code: 'EADDRINUSE', message: 'listen at 3000' })
    expect(getSafeErrorDetails(storage)).toEqual({
      name: 'Error',
      code: 'ERR_STORAGE_CONFIG',
      message: 'accessKey=[REDACTED]'
    })
  })
  it('omits arbitrary text, validates codes and bounds hostile causes', () => {
    const error = Object.assign(new Error('Bearer synthetic-secret accessKey=synthetic-secret'), {
      code: 'ERR_REQUEST synthetic-secret'
    })
    expect(JSON.stringify(getSafeErrorDetails(error))).not.toContain('synthetic-secret')
    Object.defineProperty(error, 'cause', {
      get: () => {
        throw new Error('synthetic-secret')
      }
    })
    expect(() => getSafeErrorDetails(error)).not.toThrow()
    let nested: Error = new Error('deep')
    for (let i = 0; i < 100; i++) nested = new Error('deep', { cause: nested })
    expect(JSON.stringify(getSafeErrorDetails(nested)).length).toBeLessThan(400)
  })
  it('keeps error details and strips URL credentials and query strings', () => {
    const error = Object.assign(
      new TypeError('Request to https://user:password@example.com/path?token=secret&page=1 failed'),
      { code: 'ERR_REQUEST' }
    )

    expect(getSafeErrorDetails(error)).toEqual({
      name: 'TypeError',
      code: 'ERR_REQUEST',
      message: 'Request to https://example.com/path failed'
    })
  })

  it('sanitizes nested causes without serializing their objects', () => {
    const cause = Object.assign(new Error('Inner https://u:p@example.com/a?private=1'), { code: 503 })
    const error = new Error('Outer https://u:p@example.com/b?private=2', { cause })

    expect(getSafeErrorDetails(error)).toEqual({
      name: 'Error',
      message: 'Outer https://example.com/b',
      cause: {
        name: 'Error',
        code: 503,
        message: 'Inner https://example.com/a'
      }
    })
  })

  it.each([
    { value: 'failed https://u:p@example.com/path?token=secret', message: 'failed https://example.com/path' },
    { value: 42, message: 'Operation failed' },
    { value: null, message: 'Operation failed' },
    { value: { secret: 'do-not-serialize' }, message: 'Operation failed' }
  ])('formats non-Error value $value without exposing object fields', ({ value, message }) => {
    expect(getSafeErrorDetails(value)).toEqual({ message })
  })

  it('bounds cyclic causes', () => {
    const error = new Error('outer')
    Object.assign(error, { cause: error })

    expect(getSafeErrorDetails(error)).toEqual({
      name: 'Error',
      message: 'outer',
      cause: { message: '[Circular]' }
    })
  })

  it('keeps bounded operator diagnostics while masking credential forms', () => {
    const secret = 'synthetic-private-value'
    const message = `listen EADDRINUSE port 3000; https://user:${secret}@example.com/path?token=${secret}#${secret} 'https://user:p'${secret}@quoted.example.com/a?x=${secret}' password=${secret},tail secret:${secret} token=${secret} key:${secret} credential:${secret} authorization:${secret} accessKey:${secret} Bearer ${secret} Basic ${secret} eyJhbGci.eyJwYXlsb2Fk.c2ln localhost:3000/a?q=${secret} 127.0.0.1:8080/a#${secret} /local/path?q=${secret}`
    const error = Object.assign(new Error(message), {
      code: 'EADDRINUSE',
      cause: `Cause: user:${secret}@example.com/a?q=${secret}#${secret}`
    })
    const result = JSON.stringify(getSafeErrorDetails(error))
    expect(result).toContain('port 3000')
    expect(result).toContain('example.com/path')
    expect(result).not.toContain(secret)
    expect(result).not.toContain('tail')
    expect(result).not.toContain('eyJhbGci.eyJwYXlsb2Fk.c2ln')
    expect(getSafeErrorDetails(new Error('Unknown failure while reading index')).message).toContain('reading index')
    expect(getSafeErrorDetails('String failure while opening socket').message).toContain('opening socket')
    const long = getSafeErrorDetails(new Error('x'.repeat(1_000_000)))
    expect(String(long.message).length).toBeLessThan(2200)
  })
})

describe('error formatter review regressions', () => {
  it('masks sensitive assignments after prefixes and preserves ordinary values', () => {
    const inputs = [
      'Error: password=example',
      'Error: client_secret=example',
      'a: b: token=x',
      'Error: password= example',
      'Error: "password=example"',
      'Error: {"password":"example"}'
    ]
    for (const input of inputs) {
      for (const error of [new Error(input), new Error('outer', { cause: input }), input]) {
        expect(JSON.stringify(getSafeErrorDetails(error))).not.toContain('example')
        expect(JSON.stringify(getSafeErrorDetails(error))).not.toContain('token=x')
      }
    }
    expect(getSafeErrorDetails('Error: port: 3000').message).toContain('port: 3000')
    expect(getSafeErrorDetails({ code: `HTTP_${'A'.repeat(60)}` }).code).toBe(`HTTP_${'A'.repeat(60)}`)
  })
  it('omits an incomplete trailing token at the message limit', () => {
    const prefix = 'Request failed ' + ' '.repeat(2020)
    for (const token of ['https://user:private@example.com/path', 'eyJhbGci.eyJwYXlsb2Fk.signature']) {
      const message = String(getSafeErrorDetails(new Error(prefix + token)).message)
      expect(message).not.toContain('private')
      expect(message).not.toContain('eyJhbGci')
      expect(message.trimEnd()).toBe('Request failed')
    }
    expect(getSafeErrorDetails('x'.repeat(2050)).message).toBe('[Truncated]')
  })

  it('masks URL credentials after an assignment delimiter', () => {
    expect(getSafeErrorDetails('details=https://user:private@example.com/path').message).toBe(
      'details=https://example.com/path'
    )
  })

  it('masks normalized assignment keys in messages, causes and thrown strings', () => {
    const input = 'secretKey=private apiKey:private client_secret=private x-api-key:private'
    for (const error of [new Error(input), new Error('outer', { cause: input }), input]) {
      expect(JSON.stringify(getSafeErrorDetails(error))).not.toContain('private')
    }
  })

  it('keeps bounded diagnostic identifiers and rejects malformed codes', () => {
    expect(getSafeErrorDetails({ code: 'UND_ERR_CONNECT_TIMEOUT' }).code).toBe('UND_ERR_CONNECT_TIMEOUT')
    expect(getSafeErrorDetails({ code: 'bad-code' }).code).toBeUndefined()
    expect(getSafeErrorDetails({ code: 'A'.repeat(65) }).code).toBeUndefined()
  })
})

describe('safeHttpLogFormat', () => {
  it('formats like morgan short with redacted url', () => {
    const tokens = {
      'remote-addr': () => '127.0.0.1',
      'remote-user': () => undefined,
      method: () => 'GET',
      'http-version': () => '1.1',
      status: () => '200',
      res: (_req: unknown, _res: unknown, field?: string) => (field === 'content-length' ? '12' : undefined),
      'response-time': () => '3.1'
    }
    expect(safeHttpLogFormat(tokens, { originalUrl: '/a?token=abc' }, {})).toBe(
      '127.0.0.1 - GET /a?token=[REDACTED] HTTP/1.1 200 12 - 3.1 ms'
    )
  })
})

describe('consoleLogger', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('masks sensitive values in log output', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => {})
    consoleLogger({}).info('request', {
      token: SECRET,
      headers: { authorization: SECRET },
      url: '/a?token=abc',
      user: 'u1'
    })
    const printed = info.mock.calls[0].join(' ')
    expect(printed).not.toContain('SECRET-VALUE')
    expect(printed).not.toContain('token=abc')
    expect(printed).toContain('token="[REDACTED]"')
    expect(printed).toContain('"authorization":"[REDACTED]"')
    expect(printed).toContain('url="/a?token=[REDACTED]"')
    expect(printed).toContain('user="u1"')
  })

  it('does not lose errors with cyclic references', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    const err: any = new Error('boom')
    err.self = err
    consoleLogger({}).error('failed', { err })
    const printed = error.mock.calls[0].join(' ')
    expect(printed).toContain('"message":"boom"')
    expect(printed).not.toContain('[UNSERIALIZABLE]')
  })
})

describe('independent error redaction rules', () => {
  it('masks generated credential combinations without losing ordinary diagnostics', () => {
    const prefixes = ['', 'Error: ', 'a: b: ']
    for (let code = 33; code <= 126; code++) {
      const character = String.fromCharCode(code)
      const secret = `beginSecret${character}endSecret`
      const wrappers = [
        `password=${secret}`,
        `password:${secret}`,
        `{"password":"${secret.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"}`,
        `Bearer ${secret}`,
        `Basic ${secret}`,
        `Authorization: Bearer ${secret}`,
        `Proxy-Authorization: Basic ${secret}`,
        `Cookie: sid=${secret} other=${secret}`,
        `Authorization: Bearer ${secret} scope=${secret}\nport: 3000`,
        `https://user:${secret}@example.org/path`,
        `user:${secret}@example.org/path`,
        `https://example.org/path?token=${secret}`
      ]
      for (const prefix of prefixes) {
        for (const wrapper of wrappers) {
          expect(String(getSafeErrorDetails(prefix + wrapper).message)).not.toContain('endSecret')
        }
        for (const wrapper of [
          `Authorization: Bearer ${secret} password=${secret}`,
          `https://user:${secret}@example.org/path?token=${secret}`
        ]) {
          expect(String(getSafeErrorDetails(prefix + wrapper).message)).not.toContain('endSecret')
        }
      }
    }
    expect(getSafeErrorDetails('Error: port: 3000').message).toContain('port: 3000')
    expect(getSafeErrorDetails('Failed at https://example.org:8443/path').message).toContain('example.org:8443/path')
    expect(getSafeErrorDetails('A normal sentence remains readable').message).toContain('normal sentence')
  })
})

describe('remaining error credential forms', () => {
  it('masks standalone queries, SMTP AUTH and named credentials', () => {
    const inputs = [
      '?code=private&state=ok',
      'callback?name=private&state=ok',
      ...['PLAIN', 'LOGIN', 'XOAUTH2', 'CRAM-MD5'].map((mechanism) => `AUTH ${mechanism} private`),
      ...[
        'accessKeyId',
        'client_assertion',
        'assertion',
        'code_verifier',
        'refresh_token',
        'id_token',
        'session',
        'sessionId',
        'signature',
        'sas'
      ].map((key) => `${key}=private`)
    ]
    for (const input of inputs) {
      expect(String(getSafeErrorDetails(input).message)).not.toContain('private')
    }
  })

  it('keeps ordinary code diagnostics readable', () => {
    expect(getSafeErrorDetails('code: 500').message).toBe('code: 500')
    expect(getSafeErrorDetails('code=ECONNREFUSED').message).toBe('code=ECONNREFUSED')
  })
})
