// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  type AccountUuid,
  type Class,
  type Doc,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  type PersonId,
  type Ref,
  type SessionData,
  systemAccount,
  systemAccountUuid,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import platform from '@hcengineering/platform'
import type { PipelineContext } from '@hcengineering/server-core'
import { DOMAIN_PREFERENCE, PrivateMiddleware } from '../private'

it('routes each conditional preference change to its own account', async () => {
  const hierarchy = new Hierarchy()
  const context: PipelineContext = {
    hierarchy,
    modelDb: new ModelDb(hierarchy),
    workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
    branding: null,
    contextVars: {}
  }
  const first = 'person-one' as PersonId
  const second = 'person-two' as PersonId
  const owner = 'account-one' as AccountUuid
  const other = 'account-two' as AccountUuid
  const session: SessionData = {
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    account: systemAccount,
    service: 'test',
    sessionId: 'test-session',
    workspace: context.workspace,
    socialStringsToUsers: new Map([
      [first, { accontUuid: owner, role: AccountRole.User }],
      [second, { accontUuid: other, role: AccountRole.User }]
    ])
  }
  const ctx = Object.assign(new MeasureMetricsContext('test', {}), { contextData: session })
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue(DOMAIN_PREFERENCE)
  const middleware = await PrivateMiddleware.create(ctx, context, undefined)
  const factory = new TxFactory(systemAccount.primarySocialId)
  const makePreference = (by: PersonId): ReturnType<typeof factory.createTxCreateDoc<Doc>> =>
    factory.createTxCreateDoc(
      'test:class:Preference' as Ref<Class<Doc>>,
      core.space.Workspace,
      {},
      undefined,
      undefined,
      by
    )
  const firstPreference = makePreference(first)
  const secondPreference = makePreference(second)
  const transaction = factory.createTxApplyIf(
    core.space.Tx,
    'preference',
    [],
    [],
    [firstPreference, secondPreference],
    undefined
  )

  await middleware.tx(ctx, [transaction])

  const target = session.broadcast.targets['checkDomain' + systemAccountUuid]
  expect(await target?.(firstPreference)).toEqual({ target: [systemAccountUuid, systemAccountUuid, owner] })
  expect(await target?.(secondPreference)).toEqual({ target: [systemAccountUuid, systemAccountUuid, other] })
})

describe('conditional preference author check', () => {
  const own = 'person-own' as PersonId
  const foreign = 'person-foreign' as PersonId

  async function submit (by: PersonId): Promise<void> {
    const hierarchy = new Hierarchy()
    const context: PipelineContext = {
      hierarchy,
      modelDb: new ModelDb(hierarchy),
      workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
      branding: null,
      contextVars: {}
    }
    const session: SessionData = {
      broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
      contextCache: new Map(),
      removedMap: new Map(),
      account: {
        ...systemAccount,
        uuid: 'account-own' as AccountUuid,
        role: AccountRole.User,
        primarySocialId: own,
        socialIds: [own]
      },
      service: 'test',
      sessionId: 'test-session',
      workspace: context.workspace,
      socialStringsToUsers: new Map()
    }
    const ctx = Object.assign(new MeasureMetricsContext('test', {}), { contextData: session })
    jest.spyOn(hierarchy, 'getDomain').mockReturnValue(DOMAIN_PREFERENCE)
    const middleware = await PrivateMiddleware.create(ctx, context, undefined)
    const factory = new TxFactory(own)
    const preference = factory.createTxCreateDoc(
      'test:class:Preference' as Ref<Class<Doc>>,
      core.space.Workspace,
      {},
      undefined,
      undefined,
      by
    )
    await middleware.tx(ctx, [factory.createTxApplyIf(core.space.Tx, 'preference', [], [], [preference], undefined)])
  }

  it('accepts a conditional preference change by the current user', async () => {
    await submit(own)
  })

  it('rejects a conditional preference change on behalf of another user', async () => {
    await expect(submit(foreign)).rejects.toMatchObject({ status: { code: platform.status.Forbidden } })
  })
})
