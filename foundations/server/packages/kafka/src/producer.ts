// SPDX-License-Identifier: EPL-2.0

import type { MeasureContext } from '@hcengineering/core'
import type { ISocketFactory, KafkaConfig, Producer, ProducerRecord, RecordMetadata } from 'kafkajs'
import { Kafka, Partitioners } from 'kafkajs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { connect, isIP } from 'node:net'
import { connect as connectTls } from 'node:tls'

/** Allow a temporary broker stall to clear without abandoning a write already on the wire. @public */
export const QUEUE_REQUEST_TIMEOUT = 60_000
const OPERATION_LIMIT = 75_000
const RETIREMENT_LIMIT = 120_000
const SEND_RETRY_LIMIT = 30_000
const SEND_RETRY_DELAY = 500

/** No Produce request for this record was sent. @public */
export class QueueSendNotSentError extends Error {
  constructor (cause: unknown) {
    super('Kafka write was not sent', { cause })
    this.name = 'QueueSendNotSentError'
  }
}

class RetryableSendError extends QueueSendNotSentError {}

function isConnectionFailure (error: unknown): boolean {
  const err =
    error instanceof Error &&
    (error.name === 'KafkaJSNumberOfRetriesExceeded' || error.name === 'KafkaJSNonRetriableError')
      ? error.cause
      : error
  return (
    err instanceof Error &&
    (err.name === 'KafkaJSConnectionClosedError' ||
      (err.name === 'KafkaJSConnectionError' &&
        (('code' in err && err.code === 'ECONNREFUSED') ||
          err.message === 'Not connected' ||
          err.message === 'Connection timeout')))
  )
}

function targetsOnePartition ({ messages }: ProducerRecord): boolean {
  if (messages.length <= 1) return true
  const { partition, key } = messages[0]
  if (partition != null) return messages.every((msg) => msg.partition === partition)
  if (key == null) return false
  const targetKey = Buffer.isBuffer(key) ? key : Buffer.from(key)
  return messages.every((msg) => {
    if (msg.partition != null || msg.key == null) return false
    return (Buffer.isBuffer(msg.key) ? msg.key : Buffer.from(msg.key)).equals(targetKey)
  })
}

/** Kafka may have stored the record even though the producer could not confirm the write. @public */
export class QueueSendUnconfirmedError extends Error {
  constructor (cause: unknown) {
    super('Kafka write could not be confirmed', { cause })
    this.name = 'QueueSendUnconfirmedError'
  }
}

async function within<T> (work: Promise<T>, description: string, limit = OPERATION_LIMIT): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Kafka ${description} exceeded its deadline`))
        }, limit)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

interface SendAttempt {
  mayHaveWrittenProduce: boolean
}

interface Connection {
  producer: Producer
  sendContext: AsyncLocalStorage<SendAttempt>
  queuedBrokers: Set<string>
  opening: Promise<void>
  ready: Promise<void>
  sending: Map<Promise<RecordMetadata[]>, SendAttempt>
  retiring?: Promise<void>
}

/** Maintains one producer connection and retries writes only before they reach a socket. @public */
export class RecoveringProducer {
  private connection: Connection | undefined
  private closed = false
  private retryDelay = 1000
  private retryAt = 0
  private connectionError: unknown

  constructor (
    private readonly ctx: MeasureContext,
    private readonly topic: string,
    private readonly config: KafkaConfig,
    private readonly allowAutoTopicCreation = true
  ) {}

  isClosed (): boolean {
    return this.closed
  }

  private open (): Connection {
    const sendContext = new AsyncLocalStorage<SendAttempt>()
    const queuedBrokers = new Set<string>()
    const sending = new Map<Promise<RecordMetadata[]>, SendAttempt>()
    const socketFactory: ISocketFactory = ({ host, port, ssl, onConnect }) => {
      const socket = ssl
        ? connectTls({ host, port, ...(!isIP(host) ? { servername: host } : {}), ...ssl }, onConnect)
        : connect({ host, port }, onConnect)
      socket.setKeepAlive(true, 60_000)
      const write = socket.write.bind(socket)
      socket.write = (
        data: Uint8Array | string,
        encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
        callback?: (error?: Error | null) => void
      ) => {
        // KafkaJS writes an encoded frame: four size bytes, then the two-byte API key (Produce = 0).
        if (Buffer.isBuffer(data) && data.length >= 6 && data.readInt16BE(4) === 0) {
          const attempt = sendContext.getStore()
          if (attempt !== undefined) attempt.mayHaveWrittenProduce = true
        }
        return typeof encodingOrCallback === 'function'
          ? write(data, encodingOrCallback)
          : write(data, encodingOrCallback, callback)
      }
      return socket
    }
    const producer = new Kafka({ ...this.config, requestTimeout: QUEUE_REQUEST_TIMEOUT, socketFactory }).producer({
      allowAutoTopicCreation: this.allowAutoTopicCreation,
      createPartitioner: Partitioners.DefaultPartitioner,
      retry: { retries: 0 }
    })
    producer.on(producer.events.REQUEST_QUEUE_SIZE, ({ payload: { broker, queueSize } }) => {
      if (queueSize > 0) {
        queuedBrokers.add(broker)
        // A throttled request can later reach the socket in a different send's context.
        for (const attempt of sending.values()) attempt.mayHaveWrittenProduce = true
      } else {
        queuedBrokers.delete(broker)
      }
    })
    let timedOut = false
    const removeListener = producer.on(producer.events.REQUEST_TIMEOUT, () => {
      timedOut = true
    })
    const opening = Promise.resolve().then(async () => {
      try {
        await producer.connect()
        // KafkaJS can report success after an unanswered ApiVersions request on the same socket.
        if (timedOut) throw new Error('Kafka request timed out while connecting')
      } finally {
        removeListener()
      }
    })
    const connection: Connection = {
      producer,
      sendContext,
      queuedBrokers,
      opening,
      sending,
      ready: within(opening, 'connect')
        .then(() => {
          this.retryDelay = 1000
        })
        .catch((err: unknown) => {
          this.connectionError = err
          this.retryAt = Date.now() + this.retryDelay
          this.ctx.error('failed to connect producer', { err, topic: this.topic, retryDelay: this.retryDelay })
          this.retryDelay = Math.min(2 * this.retryDelay, 10_000)
          void this.retire(connection)
          throw err
        })
    }
    this.connection = connection
    return connection
  }

  private retire (connection: Connection): Promise<void> {
    connection.retiring ??= (async () => {
      const watchdog = setTimeout(() => {
        this.ctx.error('Kafka producer did not shut down before its deadline', { topic: this.topic })
        process.exit(1)
      }, RETIREMENT_LIMIT)
      watchdog.unref()
      try {
        // Wait for the actual connect() and sends, not their deadlines. This also covers a late successful connect().
        await Promise.allSettled([connection.opening, ...connection.sending.keys()])
        await connection.producer.disconnect()
        this.connection = undefined
      } catch (error) {
        this.ctx.error('Failed to close Kafka producer', { topic: this.topic, error })
        process.exit(1)
      } finally {
        clearTimeout(watchdog)
      }
    })()
    return connection.retiring
  }

  async connect (): Promise<void> {
    await this.getConnection()
  }

  private async getConnection (): Promise<Connection> {
    if (this.closed) throw new Error(`Producer for ${this.topic} is closed`)
    const current = this.connection
    if (current?.retiring !== undefined) throw new RetryableSendError(new Error('Kafka producer is reconnecting'))
    if (current === undefined && Date.now() < this.retryAt) throw this.connectionError
    const connection = current ?? this.open()
    await connection.ready
    if (this.closed) throw new Error(`Producer for ${this.topic} is closed`)
    if (connection.retiring !== undefined) {
      throw new RetryableSendError(new Error(`Producer for ${this.topic} is reconnecting`))
    }
    return connection
  }

  async send (record: ProducerRecord): Promise<RecordMetadata[]> {
    const deadline = performance.now() + SEND_RETRY_LIMIT
    let retrying = false
    for (;;) {
      try {
        return await this.sendOnce(record, retrying ? deadline : undefined)
      } catch (error) {
        const remaining = deadline - performance.now()
        if (!(error instanceof RetryableSendError) || remaining <= SEND_RETRY_DELAY || this.closed) throw error
      }
      await new Promise<void>((resolve) => setTimeout(resolve, SEND_RETRY_DELAY))
      retrying = true
    }
  }

  private async sendOnce (record: ProducerRecord, deadline?: number): Promise<RecordMetadata[]> {
    let connection: Connection
    try {
      if (deadline === undefined) {
        connection = await this.getConnection()
      } else {
        const remaining = deadline - performance.now()
        if (remaining <= 0) throw new Error('Kafka send retry deadline exceeded')
        connection = await within(this.getConnection(), 'reconnect', remaining)
        if (performance.now() >= deadline) throw new Error('Kafka send retry deadline exceeded')
      }
    } catch (error) {
      if (error instanceof RetryableSendError) throw error
      throw isConnectionFailure(error) ? new RetryableSendError(error) : new QueueSendNotSentError(error)
    }
    // Reserve synchronously after rechecking the connection.
    if (this.closed) throw new QueueSendNotSentError(new Error(`Producer for ${this.topic} is closed`))
    if (connection.retiring !== undefined) {
      throw new RetryableSendError(new Error(`Producer for ${this.topic} is reconnecting`))
    }
    const attempt: SendAttempt = { mayHaveWrittenProduce: connection.queuedBrokers.size > 0 }
    const sending = Promise.resolve().then(
      async () => await connection.sendContext.run(attempt, async () => await connection.producer.send(record))
    )
    connection.sending.set(sending, attempt)
    void sending.then(
      () => connection.sending.delete(sending),
      () => connection.sending.delete(sending)
    )
    try {
      return await within(sending, 'send')
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined
      if (![error, cause].some((item) => item instanceof Error && item.name === 'KafkaJSProtocolError')) {
        void this.retire(connection)
      }
      // A reconnect error can hide a lost Produce response. A batch might still write to another leader.
      if (isConnectionFailure(error) && !attempt.mayHaveWrittenProduce && targetsOnePartition(record)) {
        throw new RetryableSendError(error)
      }
      throw new QueueSendUnconfirmedError(error)
    }
  }

  async close (): Promise<void> {
    this.closed = true
    if (this.connection !== undefined) await this.retire(this.connection)
  }
}
