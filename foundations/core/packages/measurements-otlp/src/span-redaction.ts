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

import { redactUrl, sanitizeForLog } from '@hcengineering/measurements'
import type { Attributes, AttributeValue } from '@opentelemetry/api'
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-node'

const URL_ATTRIBUTES = new Set(['http.url', 'http.target', 'url.full', 'url.path'])
const URL_QUERY_ATTRIBUTE = 'url.query'

function redactAttribute (key: string, value: AttributeValue | undefined): AttributeValue | undefined {
  const safe = sanitizeForLog(value, key)
  if (typeof safe !== 'string') return safe
  if (URL_ATTRIBUTES.has(key)) return redactUrl(safe)
  if (key === URL_QUERY_ATTRIBUTE) {
    return safe.startsWith('?') ? redactUrl(safe) : redactUrl(`?${safe}`).slice(1)
  }
  return safe
}

function redactAttributes (attributes: Attributes): Attributes {
  const result: Attributes = {}
  for (const [key, value] of Object.entries(attributes)) {
    result[key] = redactAttribute(key, value)
  }
  return result
}

export function redactSpan (span: ReadableSpan): ReadableSpan {
  return Object.create(span, {
    attributes: { value: redactAttributes(span.attributes), enumerable: true },
    events: {
      value: span.events.map((event) =>
        event.attributes === undefined ? event : { ...event, attributes: redactAttributes(event.attributes) }
      ),
      enumerable: true
    },
    links: {
      value: span.links.map((link) =>
        link.attributes === undefined ? link : { ...link, attributes: redactAttributes(link.attributes) }
      ),
      enumerable: true
    },
    status: {
      value:
        span.status.message === undefined
          ? span.status
          : { ...span.status, message: sanitizeForLog(span.status.message) },
      enumerable: true
    }
  })
}

export class RedactingSpanExporter implements SpanExporter {
  constructor (private readonly exporter: SpanExporter) {}

  export (spans: ReadableSpan[], resultCallback: Parameters<SpanExporter['export']>[1]): void {
    this.exporter.export(spans.map(redactSpan), resultCallback)
  }

  async shutdown (): Promise<void> {
    await this.exporter.shutdown()
  }

  async forceFlush (): Promise<void> {
    await this.exporter.forceFlush?.()
  }
}
