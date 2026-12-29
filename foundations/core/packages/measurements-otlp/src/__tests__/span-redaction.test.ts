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

import { SpanStatusCode } from '@opentelemetry/api'
import {
  InMemorySpanExporter,
  NodeTracerProvider,
  SimpleSpanProcessor,
  type ReadableSpan
} from '@opentelemetry/sdk-trace-node'
import { RedactingSpanExporter } from '../span-redaction'
import { OpenTelemetryMetricsContext } from '../telemetry'

const DB_URL = 'postgresql://root:pa55@db:26257/x'
const SAFE_DB_URL = 'postgresql://root:[REDACTED]@db:26257/x'

const memory = new InMemorySpanExporter()
const provider = new NodeTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(new RedactingSpanExporter(memory))]
})
const tracer = provider.getTracer('span-redaction')

function exported (): ReadableSpan {
  const spans = memory.getFinishedSpans()
  expect(spans).toHaveLength(1)
  return spans[0]
}

beforeEach(() => {
  memory.reset()
})
afterAll(async () => {
  await provider.shutdown()
})

it('masks attributes by key and passwords in URLs', () => {
  const span = tracer.startSpan('request')
  span.setAttributes({ token: 'SECRET', dbUrl: DB_URL, urls: [DB_URL], workspace: 'w', count: 1, hasPassword: true })
  span.end()
  expect(exported().attributes).toEqual({
    token: '[REDACTED]',
    dbUrl: SAFE_DB_URL,
    urls: [SAFE_DB_URL],
    workspace: 'w',
    count: 1,
    hasPassword: true
  })
})

it('masks query parameters in URL attributes of HTTP instrumentations', () => {
  const span = tracer.startSpan('GET')
  span.setAttributes({
    'http.url': 'http://host/a?token=SECRET&x=1',
    'http.target': '/a?token=SECRET&x=1',
    'url.full': 'http://host/a?token=SECRET&x=1',
    'url.query': 'token=SECRET&x=1'
  })
  span.end()
  expect(exported().attributes).toEqual({
    'http.url': 'http://host/a?token=[REDACTED]&x=1',
    'http.target': '/a?token=[REDACTED]&x=1',
    'url.full': 'http://host/a?token=[REDACTED]&x=1',
    'url.query': 'token=[REDACTED]&x=1'
  })
})

it('masks recorded exceptions and status, keeps identity and timing', () => {
  const span = tracer.startSpan('request')
  span.recordException(new Error(`connect ${DB_URL}`))
  span.setStatus({ code: SpanStatusCode.ERROR, message: `connect ${DB_URL}` })
  span.end()
  const result = exported()
  expect(result.status).toEqual({ code: SpanStatusCode.ERROR, message: `connect ${SAFE_DB_URL}` })
  expect(result.events[0].attributes?.['exception.message']).toBe(`connect ${SAFE_DB_URL}`)
  expect(JSON.stringify(result.events)).not.toContain('pa55')
  expect(result.spanContext()).toEqual(span.spanContext())
  expect(result.name).toBe('request')
  expect(result.ended).toBe(true)
  expect(result.duration).toHaveLength(2)
})

it('masks nested operation params of the measure context', async () => {
  const ctx = new OpenTelemetryMetricsContext('root', tracer, undefined, undefined, {})
  await ctx.with(
    'operation',
    {},
    async () => 1,
    () => ({ request: { token: 'SECRET', dbUrl: DB_URL, id: 'r1' } }),
    {
      span: true
    }
  )
  expect(JSON.parse(exported().attributes.request as string)).toEqual({
    token: '[REDACTED]',
    dbUrl: SAFE_DB_URL,
    id: 'r1'
  })
})

it.each(['error', 'info', 'warn', 'debug'] as const)('masks passwords in the body of %s log records', (level) => {
  const emit = jest.fn()
  const logger: any = { [level]: jest.fn() }
  const ctx = new OpenTelemetryMetricsContext(
    'root',
    tracer,
    undefined,
    undefined,
    {},
    {},
    undefined,
    logger,
    undefined,
    undefined,
    { emit } as any,
    undefined,
    'debug'
  )
  ctx[level](`connect ${DB_URL}`, { dbUrl: DB_URL })
  expect(emit).toHaveBeenCalledTimes(1)
  expect(emit.mock.calls[0][0]).toMatchObject({
    body: `connect ${SAFE_DB_URL}`,
    attributes: { dbUrl: SAFE_DB_URL }
  })
})
