// SPDX-License-Identifier: EPL-2.0
import { AsyncLocalStorage } from 'node:async_hooks'
import { getLogger, type Logger } from 'nodemailer/lib/shared'

interface MailAttempt {
  signal: AbortSignal
  phase: 'preparing' | 'smtp' | 'data' | 'ses'
}

export const mailAttempt = new AsyncLocalStorage<MailAttempt>()

export function smtpPhaseLogger (attempt: MailAttempt): Logger {
  return {
    ...getLogger({ logger: false }),
    debug (fields: { tnx?: string }, command: string): void {
      if (fields.tnx === 'client' && command === 'DATA') attempt.phase = 'data'
    }
  }
}

export class ProviderNonAcceptance extends Error {
  constructor (
    readonly status: 502 | 503,
    readonly reason: string
  ) {
    super(reason)
  }
}

export interface TransportFailure {
  code?: string
  message?: string
  name?: string
  command?: string
  responseCode?: number
  rejectedErrors?: TransportFailure[]
  $metadata?: { httpStatusCode?: number }
}

export function smtpFailure (error: TransportFailure, data: boolean): ProviderNonAcceptance | undefined {
  const { code, command, responseCode = 0 } = error
  if (
    data &&
    !((code === 'EMESSAGE' || code === 'EENVELOPE') && command === 'DATA' && responseCode >= 400 && responseCode < 600)
  ) {
    return
  }

  if (responseCode >= 400 && responseCode < 600) {
    // When all recipients are rejected, Nodemailer exposes the last reply and the individual replies.
    const transient =
      responseCode < 500 ||
      error.rejectedErrors?.some(({ responseCode = 0 }) => responseCode >= 400 && responseCode < 500) === true
    return transient
      ? new ProviderNonAcceptance(503, 'smtp_transient_rejection')
      : new ProviderNonAcceptance(502, 'smtp_permanent_rejection')
  }
  if (code === 'EAUTH') return new ProviderNonAcceptance(502, 'smtp_authentication_failed')
  if (code === 'ETLS' || error.message?.includes('SSL routines:') === true) {
    return new ProviderNonAcceptance(502, 'smtp_tls_failed')
  }
  if (code === 'EENVELOPE') return new ProviderNonAcceptance(502, 'smtp_invalid_envelope')
  return new ProviderNonAcceptance(503, 'smtp_connection_failed')
}

export function sesFailure (error: TransportFailure): ProviderNonAcceptance | undefined {
  if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') {
    return new ProviderNonAcceptance(503, 'ses_connection_failed')
  }
  const status = error.$metadata?.httpStatusCode
  // The SDK made one attempt. A definitive API rejection is safe; a timeout
  // or server error can follow acceptance.
  if (isSesThrottle(error)) return new ProviderNonAcceptance(503, 'ses_throttled')
  if (error.name === 'RequestTimeout' || error.name === 'RequestTimeoutException' || status === 408) return
  if (status !== undefined && status >= 400 && status < 500) {
    return new ProviderNonAcceptance(502, 'ses_rejected')
  }
}

export function isSesThrottle (error: TransportFailure): boolean {
  return (
    error.$metadata?.httpStatusCode === 429 ||
    error.name === 'ThrottlingException' ||
    error.name === 'TooManyRequestsException'
  )
}

export function errorKind (error: unknown): string {
  const name = error instanceof Error ? error.name : ''
  return /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(name) ? name : 'UnknownError'
}
