import { concatLink, MeasureContext } from '@hcengineering/core'

import config from './config'
import { MailMessage } from './types'

export async function sendEmail (ctx: MeasureContext, message: MailMessage, secret: string): Promise<void> {
  const mailURL = config.mailUrl
  if (mailURL === undefined || mailURL === '') {
    ctx.error('Please provide email service url to enable email sending')
    return
  }
  const mailAuth = config.mailAuth

  let response: Response
  try {
    response = await fetch(concatLink(mailURL, '/send'), {
      method: 'POST',
      signal: AbortSignal.timeout(25_000),
      headers: {
        'Content-Type': 'application/json',
        ...(mailAuth != null ? { Authorization: `Bearer ${mailAuth}` } : {})
      },
      body: JSON.stringify({
        ...message,
        password: secret,
        apiKey: mailAuth
      })
    })
  } catch (error) {
    ctx.error('Email delivery outcome is unknown', { reason: error instanceof Error ? error.name : 'UnknownError' })
    return
  }
  if (response.status === 202) {
    ctx.warn('Email delivery was not fully confirmed', { status: response.status })
  } else if (!response.ok) {
    ctx.error('Email request failed', { status: response.status })
  }
}
