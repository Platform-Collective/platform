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

import { trace, type ProxyTracerProvider } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import type { NodeTracerProvider, ReadableSpan } from '@opentelemetry/sdk-trace-node'
import { initOpenTelemetrySDK } from '../telemetry'

jest.mock('@opentelemetry/auto-instrumentations-node', () => ({
  getNodeAutoInstrumentations: () => []
}))

it('SDK exports spans only through redaction', async () => {
  const previousEnv = { ...process.env }
  const previousHandlers = new Set(process.listeners('SIGTERM'))
  const spans: ReadableSpan[] = []
  jest.spyOn(OTLPTraceExporter.prototype, 'export').mockImplementation((items, onResult) => {
    spans.push(...items)
    onResult({ code: 0 })
  })
  jest.spyOn(console, 'log').mockImplementation(() => {})
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://localhost:4318'
  process.env.OTEL_NODE_RESOURCE_DETECTORS = 'none'
  delete process.env.OTEL_SDK_DISABLED

  try {
    expect(initOpenTelemetrySDK('redaction-test', '1.0')).toBe(true)
    const span = trace.getTracer('test').startSpan('request')
    span.setAttributes({ token: 'SECRET', workspace: 'w' })
    span.end()
    const provider = (trace.getTracerProvider() as ProxyTracerProvider).getDelegate() as NodeTracerProvider
    await provider.forceFlush()
    expect(spans.map((it) => it.attributes)).toEqual([{ token: '[REDACTED]', workspace: 'w' }])
  } finally {
    for (const handler of process.listeners('SIGTERM')) {
      if (!previousHandlers.has(handler)) process.removeListener('SIGTERM', handler)
    }
    process.env = previousEnv
    jest.restoreAllMocks()
  }
})
