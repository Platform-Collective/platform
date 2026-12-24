// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  type Account,
  type AccountUuid,
  type Class,
  type Doc,
  type Domain,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type PersonId,
  type Ref,
  type SessionData,
  systemAccountUuid,
  type Tx,
  type TxCUD,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { Middleware, PipelineContext } from '@hcengineering/server-core'
import { ConfigurationMiddleware } from '../configuration'

interface TestWorkspaceSetting extends Doc {
  theme?: string
  dateNotation?: 'regional' | 'iso'
  identificationColor?: string
}

const WORKSPACE_SETTING = 'setting:class:WorkspaceSetting' as Ref<Class<TestWorkspaceSetting>>
const WORKSPACE_SETTING_ID = 'setting:ids:WorkspaceSetting' as Ref<TestWorkspaceSetting>
const AUTHOR = 'test:person:Author' as PersonId
const WORKSPACE = { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' }

function makeAccount (role: AccountRole, uuid = 'test:account:User' as AccountUuid): Account {
  return { uuid, role, primarySocialId: AUTHOR, socialIds: [AUTHOR], fullSocialIds: [] }
}

async function makeMiddleware (): Promise<ConfigurationMiddleware> {
  const hierarchy = new Hierarchy()
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue('setting' as Domain)
  const context: PipelineContext = {
    hierarchy,
    modelDb: new ModelDb(hierarchy),
    workspace: WORKSPACE,
    branding: null,
    contextVars: {}
  }
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const next = { tx: jest.fn(async () => ({})) } as unknown as Middleware
  return await ConfigurationMiddleware.create(ctx, context, next)
}

function makeContext (account: Account, admin = false): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  ctx.contextData = {
    account,
    admin,
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    service: 'test',
    sessionId: 'test',
    workspace: WORKSPACE,
    socialStringsToUsers: new Map()
  }
  return ctx
}

function themeTransactions (): Tx[] {
  const factory = new TxFactory(AUTHOR)
  const operatorUpdates = [
    { $unset: { theme: true } },
    { $rename: { theme: 'archivedTheme' } },
    { $rename: { identificationColor: 'theme' } },
    { $push: { theme: 'contrast' } },
    { $inc: { theme: 1 } }
  ]
  return [
    factory.createTxCreateDoc(WORKSPACE_SETTING, core.space.Workspace, { theme: 'contrast' }, WORKSPACE_SETTING_ID),
    factory.createTxUpdateDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID, { theme: 'contrast' }),
    ...operatorUpdates.map((operations) =>
      Object.assign(factory.createTxUpdateDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID, {}), {
        operations
      })
    ),
    factory.createTxRemoveDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID)
  ]
}

function wrappedThemeTransactions (): Tx[] {
  const factory = new TxFactory(AUTHOR)
  return themeTransactions().map((tx) =>
    factory.createTxApplyIf(core.space.Workspace, undefined, [], [], [tx as TxCUD<Doc>], 'workspace-theme-test')
  )
}

function dateNotationTransactions (): Tx[] {
  const factory = new TxFactory(AUTHOR)
  const operatorUpdates = [
    { $unset: { dateNotation: true } },
    { $rename: { dateNotation: 'archivedDateNotation' } },
    { $rename: { identificationColor: 'dateNotation' } }
  ]
  return [
    factory.createTxCreateDoc(
      WORKSPACE_SETTING,
      core.space.Workspace,
      { dateNotation: 'iso' },
      WORKSPACE_SETTING_ID
    ),
    factory.createTxUpdateDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID, { dateNotation: 'iso' }),
    ...operatorUpdates.map((operations) =>
      Object.assign(factory.createTxUpdateDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID, {}), {
        operations
      })
    ),
    factory.createTxRemoveDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID)
  ]
}

function wrappedDateNotationTransactions (): Tx[] {
  const factory = new TxFactory(AUTHOR)
  return dateNotationTransactions().map((tx) =>
    factory.createTxApplyIf(core.space.Workspace, undefined, [], [], [tx as TxCUD<Doc>], 'workspace-date-notation-test')
  )
}

describe('workspace theme authorization', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([AccountRole.User, AccountRole.Maintainer])('rejects every theme mutation for %s', async (role) => {
    const account = makeAccount(role)
    const middleware = await makeMiddleware()
    for (const tx of [...themeTransactions(), ...wrappedThemeTransactions()]) {
      await expect(async () => await middleware.tx(makeContext(account), [tx])).rejects.toHaveProperty(
        'status.code',
        'platform:status:Forbidden'
      )
    }
  })

  it.each([
    ['owner', makeAccount(AccountRole.Owner), false],
    ['admin session', makeAccount(AccountRole.User), true],
    ['system account', makeAccount(AccountRole.User, systemAccountUuid), false]
  ])('allows theme mutations for %s', async (_name, account, admin) => {
    const middleware = await makeMiddleware()
    for (const tx of [...themeTransactions(), ...wrappedThemeTransactions()]) {
      await expect(middleware.tx(makeContext(account, admin), [tx])).resolves.toEqual({})
    }
  })

  it('does not restrict unrelated workspace setting changes', async () => {
    const account = makeAccount(AccountRole.User)
    const middleware = await makeMiddleware()
    const factory = new TxFactory(AUTHOR)
    const rename = factory.createTxUpdateDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID, {})
    Object.assign(rename.operations, { $rename: { identificationColor: 'themeBackup' } })
    const txes = [
      factory.createTxCreateDoc(
        WORKSPACE_SETTING,
        core.space.Workspace,
        { identificationColor: '#3364e2' },
        WORKSPACE_SETTING_ID
      ),
      factory.createTxUpdateDoc(WORKSPACE_SETTING, core.space.Workspace, WORKSPACE_SETTING_ID, {
        identificationColor: '#3364e2'
      }),
      rename
    ]
    for (const tx of txes) {
      await expect(middleware.tx(makeContext(account), [tx])).resolves.toEqual({})
    }
  })
})

describe('workspace date notation authorization', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([AccountRole.User, AccountRole.Maintainer])('rejects every date notation mutation for %s', async (role) => {
    const account = makeAccount(role)
    const middleware = await makeMiddleware()
    for (const tx of [...dateNotationTransactions(), ...wrappedDateNotationTransactions()]) {
      await expect(async () => await middleware.tx(makeContext(account), [tx])).rejects.toHaveProperty(
        'status.code',
        'platform:status:Forbidden'
      )
    }
  })

  it.each([
    ['owner', makeAccount(AccountRole.Owner), false],
    ['admin session', makeAccount(AccountRole.User), true],
    ['system account', makeAccount(AccountRole.User, systemAccountUuid), false]
  ])('allows date notation mutations for %s', async (_name, account, admin) => {
    const middleware = await makeMiddleware()
    for (const tx of [...dateNotationTransactions(), ...wrappedDateNotationTransactions()]) {
      await expect(middleware.tx(makeContext(account, admin), [tx])).resolves.toEqual({})
    }
  })
})
