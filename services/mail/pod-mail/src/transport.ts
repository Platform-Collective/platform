//
// Copyright © 2025 Hardcore Engineering Inc.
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
import nodemailer, { type Transport, type Transporter } from 'nodemailer'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import { SESv2Client, SendEmailCommand, type SendEmailCommandOutput } from '@aws-sdk/client-sesv2'
import { setTimeout as delay } from 'node:timers/promises'
import { type Readable } from 'node:stream'

import { type Config, type SmtpConfig, type SesConfig, getTlsSettings } from './config'
import {
  isSesThrottle,
  mailAttempt,
  ProviderNonAcceptance,
  sesFailure,
  smtpFailure,
  smtpPhaseLogger,
  type TransportFailure
} from './provider-failure'

function smtp (config: SmtpConfig, username = config.Username, password = config.Password): Transporter {
  const transport: Transport<SMTPConnection.SentMessageInfo> = {
    name: 'SMTP',
    version: '1',
    send (mail, callback) {
      const attempt = mailAttempt.getStore()
      if (attempt === undefined || attempt.signal.aborted) {
        callback(new Error('SMTP attempt is not active'), undefined as never)
        return
      }
      const connection = new SMTPConnection({
        host: config.Host,
        port: config.Port,
        ...getTlsSettings(config),
        connectionTimeout: 10_000,
        logger: smtpPhaseLogger(attempt),
        transactionLog: true
      })
      let source: Readable | undefined
      const onAbort = (): void => {
        // Closing the actual connection also cancels DNS fallback and STARTTLS.
        const socket = connection._socket
        connection.close()
        if (socket) socket.destroy()
        source?.destroy()
      }
      let complete = false
      const finish = (error: Error | null, info?: SMTPConnection.SentMessageInfo): void => {
        if (complete) return
        complete = true
        attempt.signal.removeEventListener('abort', onAbort)
        connection.close()
        if (error !== null) source?.destroy()
        callback(
          error === null ? null : (smtpFailure(error, attempt.phase === 'data') ?? error),
          info as SMTPConnection.SentMessageInfo
        )
      }
      attempt.signal.addEventListener('abort', onAbort, { once: true })
      connection.on('error', finish)
      connection.once('end', () => {
        finish(new Error('Unexpected socket close'))
      })
      attempt.phase = 'smtp'
      const submit = (error?: Error): void => {
        if (error !== undefined) {
          finish(error)
        } else if (!complete && !attempt.signal.aborted) {
          try {
            source = mail.message.createReadStream()
            connection.send(mail.message.getEnvelope(), source, finish)
          } catch {
            finish(new ProviderNonAcceptance(502, 'smtp_invalid_message'))
          }
        }
      }
      connection.connect(() => {
        if (
          username !== undefined &&
          password !== undefined &&
          (connection as SMTPConnection & { allowsAuth: boolean }).allowsAuth
        ) {
          connection.login({ credentials: { user: username, pass: password } }, submit)
        } else {
          submit()
        }
      })
    }
  }
  return nodemailer.createTransport(transport)
}

function ses (config: SesConfig): Transporter {
  const client = new SESv2Client({
    region: config.Region,
    credentials: {
      accessKeyId: config.AccessKey,
      secretAccessKey: config.SecretKey
    },
    maxAttempts: 1
  })

  const sesClient = {
    config: client.config,
    async send (command: SendEmailCommand): Promise<SendEmailCommandOutput> {
      const attempt = mailAttempt.getStore()
      if (attempt === undefined) throw new Error('SES attempt is not active')
      for (let retry = 0; ; retry++) {
        attempt.signal.throwIfAborted()
        attempt.phase = 'ses'
        try {
          return await client.send(command, { abortSignal: attempt.signal })
        } catch (error) {
          if (error === null || typeof error !== 'object') throw error
          const failure = error as TransportFailure
          if (retry >= 2 || !isSesThrottle(failure)) throw sesFailure(failure) ?? error
          // Only repeat requests that SES explicitly refused.
          attempt.phase = 'preparing'
          await delay(500 * (retry + 1), undefined, { signal: attempt.signal })
        }
      }
    }
  }
  return nodemailer.createTransport({ SES: { sesClient, SendEmailCommand } })
}

export function getDefaultTransport (config: Config): Transporter {
  if (config.smtpConfig !== undefined) {
    return smtp(config.smtpConfig)
  }
  if (config.sesConfig !== undefined) {
    return ses(config.sesConfig)
  }
  throw new Error('No transport protocol is configured')
}

export function getSmtpTransport (config: SmtpConfig, user: string, pass: string): Transporter {
  return smtp(config, user, pass)
}
