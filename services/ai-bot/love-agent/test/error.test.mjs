// SPDX-License-Identifier: EPL-2.0
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'

// Load the source directly, so the test does not depend on a previous build.
const source = stripTypeScriptTypes(await readFile(new URL('../src/error.ts', import.meta.url), 'utf8'))
const { getSafeErrorDetails } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
)

test('safe diagnostics omit synthetic credentials and bound causes', () => {
  const port = Object.assign(new Error('listen at 3000'), { code: 'EADDRINUSE' })
  assert.deepEqual(getSafeErrorDetails(port), { name: 'Error', code: 'EADDRINUSE', message: 'listen at 3000' })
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

test('safe diagnostics retain bounded messages and mask credential forms', () => {
  const secret = 'synthetic-private-value'
  const message = `listen EADDRINUSE port 3000 https://user:${secret}@example.com/path?token=${secret}#${secret} password=${secret},tail secret:${secret} token=${secret} key:${secret} credential:${secret} authorization:${secret} accessKey:${secret} Bearer ${secret} Basic ${secret} 'https://user:p'${secret}@quoted.example.com/a?x=${secret}' eyJhbGci.eyJwYXlsb2Fk.c2ln localhost:3000/a?q=${secret} 127.0.0.1:8080/a#${secret} /local/path?q=${secret}`
  const error = Object.assign(new Error(message), { code: 'EADDRINUSE', cause: `Cause: user:${secret}@example.com/a?q=${secret}#${secret}` })
  const result = JSON.stringify(getSafeErrorDetails(error))
  assert.match(result, /port 3000/)
  assert.match(result, /example.com\/path/)
  assert.doesNotMatch(result, /synthetic-private-value|eyJhbGci\.eyJwYXlsb2Fk\.c2ln|tail/)
  assert.match(getSafeErrorDetails(new Error('Unknown failure while reading index')).message, /reading index/)
  assert.match(getSafeErrorDetails('String failure while opening socket').message, /opening socket/)
  assert.ok(getSafeErrorDetails(new Error('x'.repeat(1_000_000))).message.length < 2200)
})

test('error formatter review regressions', () => {
  const prefix = 'Request failed ' + ' '.repeat(2020)
  for (const token of ['https://user:private@example.com/path', 'eyJhbGci.eyJwYXlsb2Fk.signature']) {
    const message = getSafeErrorDetails(new Error(prefix + token)).message
    assert.doesNotMatch(message, /private|eyJhbGci/)
    assert.equal(message.trimEnd(), 'Request failed')
  }
  assert.equal(getSafeErrorDetails('x'.repeat(2050)).message, '[Truncated]')
  assert.equal(getSafeErrorDetails('details=https://user:private@example.com/path').message,
    'details=https://example.com/path')
  const input = 'secretKey=private apiKey:private client_secret=private x-api-key:private'
  for (const error of [new Error(input), new Error('outer', { cause: input }), input]) {
    assert.doesNotMatch(JSON.stringify(getSafeErrorDetails(error)), /private/)
  }
  assert.equal(getSafeErrorDetails({ code: 'UND_ERR_CONNECT_TIMEOUT' }).code, 'UND_ERR_CONNECT_TIMEOUT')
  assert.equal(getSafeErrorDetails({ code: 'bad-code' }).code, undefined)
  assert.equal(getSafeErrorDetails({ code: 'A'.repeat(65) }).code, undefined)
})

test('prefixed assignments are masked in messages, causes and thrown strings', () => {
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
      assert.doesNotMatch(JSON.stringify(getSafeErrorDetails(error)), /example|token=x/)
    }
  }
  assert.match(getSafeErrorDetails('Error: port: 3000').message, /port: 3000/)
  assert.equal(getSafeErrorDetails({ code: `HTTP_${'A'.repeat(60)}` }).code, `HTTP_${'A'.repeat(60)}`)
})

test('assignment values mask every printable nonspace ASCII character', () => {
  for (let code = 33; code <= 126; code++) {
    const character = String.fromCharCode(code)
    for (const quote of ['', '\'', '"']) {
      const escaped = quote === '' ? character : character.replace(/\\/g, '\\\\').replace(quote, `\\${quote}`)
      const value = `${quote}abc${escaped}def${quote}`
      for (const input of [`password=${value}`, `password:${value}`, `Error: password=${value}`]) {
        assert.doesNotMatch(JSON.stringify(getSafeErrorDetails(input)), /def/, input)
      }
    }
  }
  assert.doesNotMatch(JSON.stringify(getSafeErrorDetails('password="abc def')), /def/)
  assert.doesNotMatch(JSON.stringify(getSafeErrorDetails("password='abc def")), /def/)
})


test('independent error redaction rules mask generated credential combinations', () => {
  const prefixes = ['', 'Error: ', 'a: b: ']
  for (let code = 33; code <= 126; code++) {
    const character = String.fromCharCode(code)
    const secret = `beginSecret${character}endSecret`
    const wrappers = [
      `password=${secret}`, `password:${secret}`, `{"password":"${secret.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"}`,
      `Bearer ${secret}`, `Basic ${secret}`, `Authorization: Bearer ${secret}`, `Proxy-Authorization: Basic ${secret}`, `Cookie: sid=${secret} other=${secret}`, `Authorization: Bearer ${secret} scope=${secret}\nport: 3000`,
      `https://user:${secret}@example.org/path`, `user:${secret}@example.org/path`,
      `https://example.org/path?token=${secret}`
    ]
    for (const prefix of prefixes) {
      for (const wrapper of wrappers) {
        assert.doesNotMatch(getSafeErrorDetails(prefix + wrapper).message, /endSecret/, prefix + wrapper)
      }
      for (const wrapper of [`Authorization: Bearer ${secret} password=${secret}`, `https://user:${secret}@example.org/path?token=${secret}`]) {
        assert.doesNotMatch(getSafeErrorDetails(prefix + wrapper).message, /endSecret/, prefix + wrapper)
      }
    }
  }
  assert.match(getSafeErrorDetails('Error: port: 3000').message, /port: 3000/)
  assert.match(getSafeErrorDetails('Failed at https://example.org:8443/path').message, /example.org:8443\/path/)
  assert.match(getSafeErrorDetails('A normal sentence remains readable').message, /normal sentence/)
})


test('remaining error credential forms', () => {
  const inputs = [
    '?code=private&state=ok',
    'callback?name=private&state=ok',
    ...['PLAIN', 'LOGIN', 'XOAUTH2', 'CRAM-MD5'].map((mechanism) => `AUTH ${mechanism} private`),
    ...['accessKeyId', 'client_assertion', 'assertion', 'code_verifier', 'refresh_token',
      'id_token', 'session', 'sessionId', 'signature', 'sas'].map((key) => `${key}=private`)
  ]
  for (const input of inputs) {
    assert.doesNotMatch(String(getSafeErrorDetails(input).message), /private/, input)
  }
  assert.equal(getSafeErrorDetails('code: 500').message, 'code: 500')
  assert.equal(getSafeErrorDetails('code=ECONNREFUSED').message, 'code=ECONNREFUSED')
})
