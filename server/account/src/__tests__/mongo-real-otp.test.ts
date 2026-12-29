// SPDX-License-Identifier: EPL-2.0
import { generateUuid, MeasureMetricsContext, SocialIdType, type PersonUuid } from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import { MongoClient } from 'mongodb'
import { MongoAccountDB } from '../collections/mongo'
import { accountPlugin } from '../plugin'
import { OTP_SEND_LOCK, type SocialId } from '../types'
import { sendOtp } from '../utils'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translate: jest.fn(async () => 'test message')
}))

jest.setTimeout(90_000)

it('sends one mail and leaves one valid code for parallel MongoDB requests', async () => {
  const client = new MongoClient(process.env.MONGO_URL ?? 'mongodb://localhost:27017/?directConnection=true')
  const database = client.db(`account_otp_${generateUuid().replace(/-/g, '')}`)
  const first = new MongoAccountDB(database)
  const second = new MongoAccountDB(database)
  const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response())
  try {
    await client.connect()
    await first.init()
    const personUuid = generateUuid() as PersonUuid
    const socialIdId = await first.socialId.insertOne({
      personUuid,
      type: SocialIdType.EMAIL,
      value: 'recipient@example.test',
      key: 'email:recipient@example.test'
    })
    const socialId = (await first.socialId.findOne({ _id: socialIdId })) as SocialId
    setMetadata(accountPlugin.metadata.MAIL_URL, 'http://mail.test')
    const ctx = new MeasureMetricsContext('otp-mongo-real', {})

    await expect(
      Promise.all([sendOtp(ctx, first, null, socialId), sendOtp(ctx, second, null, socialId)])
    ).resolves.toEqual([
      { sent: true, retryOn: expect.any(Number) },
      { sent: true, retryOn: expect.any(Number) }
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const codes = await first.otp.find({ socialId: socialIdId, code: { $ne: OTP_SEND_LOCK } })
    expect(codes.filter((it) => it.expiresOn > Date.now())).toHaveLength(1)
  } finally {
    fetchMock.mockRestore()
    await database.dropDatabase()
    await client.close()
  }
})
