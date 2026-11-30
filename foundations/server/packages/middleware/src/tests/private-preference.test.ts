// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  type AccountUuid,
  type Class,
  type Doc,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  type Ref,
  type SessionData,
  systemAccount,
  systemAccountUuid,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { PipelineContext } from '@hcengineering/server-core'
import { DOMAIN_PREFERENCE, PrivateMiddleware } from '../private'

it('assigns a private broadcast target to a conditional preference creation', async () => {
  const hierarchy = new Hierarchy()
  const context: PipelineContext = {
    hierarchy,
    modelDb: new ModelDb(hierarchy),
    workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
    branding: null,
    contextVars: {}
  }
  const account = { ...systemAccount, uuid: 'preference-owner' as AccountUuid, role: AccountRole.User }
  const session: SessionData = {
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    account,
    service: 'test',
    sessionId: 'test-session',
    workspace: context.workspace,
    socialStringsToUsers: new Map()
  }
  const ctx = Object.assign(new MeasureMetricsContext('test', {}), { contextData: session })
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue(DOMAIN_PREFERENCE)
  const middleware = await PrivateMiddleware.create(ctx, context, undefined)
  const factory = new TxFactory(account.primarySocialId)
  const preference = factory.createTxCreateDoc('test:class:Preference' as Ref<Class<Doc>>, core.space.Workspace, {})
  const transaction = factory.createTxApplyIf(core.space.Tx, 'preference', [], [], [preference], undefined)

  await middleware.tx(ctx, [transaction])

  const target = session.broadcast.targets['checkDomain' + account.uuid]
  expect(await target?.(preference)).toEqual({ target: [account.uuid, systemAccountUuid] })
})
