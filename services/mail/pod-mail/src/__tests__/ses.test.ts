// SPDX-License-Identifier: EPL-2.0
import { SESv2Client } from '@aws-sdk/client-sesv2'
import { MeasureMetricsContext } from '@hcengineering/core'
import { MailClient } from '../mail'

jest.mock('../config', () => ({
  sesConfig: { Region: 'us-east-1', AccessKey: 'fixture', SecretKey: 'fixture' }
}))

it('retries an explicit SES throttle and stops when the result becomes ambiguous', async () => {
  const send = jest.spyOn(SESv2Client.prototype, 'send')
  send.mockImplementationOnce(() => {
    throw Object.assign(new Error('Throttled'), { name: 'ThrottlingException', $metadata: { httpStatusCode: 400 } })
  })
  send.mockImplementationOnce(() => {
    throw Object.assign(new Error('Unavailable'), { $metadata: { httpStatusCode: 500 } })
  })
  // Further requests must never access the real SDK.
  send.mockImplementation(() => {
    throw new Error('Unexpected third attempt')
  })
  const client = new MailClient()
  try {
    await expect(
      client.sendMessage(
        { from: 'sender@example.test', to: 'recipient@example.test', subject: 'Test', text: 'Body' },
        new MeasureMetricsContext('ses-test', {})
      )
    ).rejects.toThrow('Unavailable')
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    client.close()
    send.mockRestore()
  }
})
