// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, generateId, Hierarchy, setCurrentAccount, toFindResult } from '@hcengineering/core'
import type { AccountUuid, BenchmarkDoc, Client, TxApplyResult } from '@hcengineering/core'
import platform, { addLocation, PlatformError, Severity, Status } from '@hcengineering/platform'
import presentation, {
  createTransactionState,
  getClient,
  getClientWithTxErrors,
  runCreateTransaction,
  setClient
} from '@hcengineering/presentation'
import type {
  CreateFinalizer,
  CreateTransactionState,
  PresentationMiddleware,
  PresentationMiddlewareFactory
} from '@hcengineering/presentation'
import { addNotification } from '@hcengineering/ui'
import { viewId } from '@hcengineering/view'
import view from '../plugin'
import { AggregationMiddleware, AnalyticsMiddleware, ReadOnlyAccessMiddleware } from '../middleware'

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/presentation/src/pipeline'),
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/presentation/src/createRetry'),
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/presentation/src/utils'),
  default: jest.requireActual<{ default: typeof presentation }>('@hcengineering/presentation/src/plugin').default
}))
jest.mock('@hcengineering/platform', () => ({
  __esModule: true,
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  translate: async (key: string) => key
}))
jest.mock('@hcengineering/ui', () => ({ addNotification: jest.fn(), NotificationSeverity: { Info: 'info' } }))
jest.mock('svelte', () => ({ onDestroy: jest.fn() }))
jest.mock('@hcengineering/theme', () => ({ getCurrentLanguage: () => 'en' }))
jest.mock('../components/ReadOnlyNotification.svelte', () => ({}))
jest.mock('../components/ForbiddenNotification.svelte', () => ({}))

function setRole (role: AccountRole): void {
  setCurrentAccount({
    uuid: 'account' as AccountUuid,
    role,
    primarySocialId: core.account.System,
    socialIds: [],
    fullSocialIds: []
  })
}

const factories = [
  view.function.CreateDocMiddleware,
  view.function.AnalyticsMiddleware,
  view.function.ReadOnlyAccessMiddleware
].map(
  (createPresentationMiddleware): PresentationMiddlewareFactory => ({
    _id: generateId(),
    _class: presentation.class.PresentationMiddlewareFactory,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    createPresentationMiddleware
  })
)

interface CreateFixture {
  write: jest.Mock<Promise<TxApplyResult>, []>
  state: CreateTransactionState
  finalize: CreateFinalizer
  committed: () => void
  save: () => Promise<void>
}

async function setup (): Promise<CreateFixture> {
  const write = jest.fn<Promise<TxApplyResult>, []>().mockResolvedValue({ success: true, serverTime: 0 })
  const hierarchy = new Hierarchy()
  const transport = {
    tx: write,
    getHierarchy: () => hierarchy,
    findAll: async () => toFindResult(factories),
    close: async () => {}
  } as unknown as Client
  await setClient(transport)
  const writer = getClientWithTxErrors()
  const state = createTransactionState()
  const finalize = Object.assign(jest.fn(), {
    cancelBeforeCommit: jest.fn(),
    markCommitUncertain: jest.fn()
  })
  const committed = jest.fn()
  const id = generateId<BenchmarkDoc>()
  const save = async (): Promise<void> => {
    await runCreateTransaction({
      state,
      prepare: async () => {
        const ops = writer.apply(id, 'test-create')
        await ops.createDoc(core.class.BenchmarkDoc, core.space.Workspace, { source: 'test' }, id)
        return { context: ops, finalize, commit: async () => await ops.commit() }
      },
      extend: async () => {},
      committed
    })
  }
  return { write, state, finalize, committed, save }
}

describe('create transaction permission failures', () => {
  const forbidden = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))

  beforeAll(() => {
    addLocation(viewId, async () => ({
      default: async () => ({
        function: {
          CreateDocMiddleware: (client: Client, next: PresentationMiddleware | undefined) =>
            AggregationMiddleware.create(client, next),
          AnalyticsMiddleware: (client: Client, next: PresentationMiddleware | undefined) =>
            AnalyticsMiddleware.create(client, next),
          ReadOnlyAccessMiddleware: (client: Client, next: PresentationMiddleware | undefined) =>
            ReadOnlyAccessMiddleware.create(client, next)
        }
      })
    }))
  })

  beforeEach(() => {
    jest.clearAllMocks()
    setRole(AccountRole.User)
  })

  it('passes through the server rejection and lets the dialog retry', async () => {
    const { write, state, finalize, committed, save } = await setup()
    write.mockRejectedValueOnce(forbidden)

    await expect(save()).rejects.toBe(forbidden)
    expect(addNotification).not.toHaveBeenCalled()
    expect(state).toEqual({ creating: false, commitUncertain: false, creationCommitted: false })
    expect(finalize.cancelBeforeCommit).toHaveBeenCalledTimes(1)
    expect(finalize.markCommitUncertain).not.toHaveBeenCalled()
    expect(committed).not.toHaveBeenCalled()

    await save()
    expect(write).toHaveBeenCalledTimes(2)
    expect(finalize).toHaveBeenCalledTimes(1)
    expect(committed).toHaveBeenCalledTimes(1)
  })

  it('rejects a read-only guest before sending a write and allows another attempt', async () => {
    setRole(AccountRole.ReadOnlyGuest)
    const { write, state, finalize, save } = await setup()

    await expect(save()).rejects.toMatchObject({ status: { code: platform.status.Forbidden } })
    expect(write).not.toHaveBeenCalled()
    expect(addNotification).not.toHaveBeenCalled()
    expect(finalize.cancelBeforeCommit).toHaveBeenCalledTimes(1)
    expect(state.commitUncertain).toBe(false)

    setRole(AccountRole.User)
    await save()
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('keeps a disconnected commit uncertain and blocks a second write', async () => {
    const { write, state, finalize, committed, save } = await setup()
    write.mockRejectedValueOnce(new PlatformError(new Status(Severity.ERROR, platform.status.ConnectionClosed, {})))

    await expect(save()).rejects.toMatchObject({ status: { code: presentation.status.CreateOutcomeUnknown } })
    expect(state.commitUncertain).toBe(true)
    expect(finalize.markCommitUncertain).toHaveBeenCalledTimes(1)
    expect(finalize.cancelBeforeCommit).not.toHaveBeenCalled()
    expect(committed).not.toHaveBeenCalled()
    await expect(save()).rejects.toMatchObject({ status: { code: presentation.status.CreateOutcomeUnknown } })
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('finalizes a confirmed write once', async () => {
    const { write, state, finalize, committed, save } = await setup()

    await save()
    expect(state.creationCommitted).toBe(true)
    expect(finalize).toHaveBeenCalledTimes(1)
    expect(committed).toHaveBeenCalledTimes(1)
    await expect(save()).rejects.toMatchObject({ status: { code: presentation.status.CreateAlreadyCommitted } })
    expect(write).toHaveBeenCalledTimes(1)
  })

  it.each([
    [AccountRole.Guest, view.string.PermissionWarningTitle, 1],
    [AccountRole.ReadOnlyGuest, view.string.ReadOnlyWarningTitle, 0]
  ])('keeps the notice and empty result for a standard write as %s', async (role, title, transportCalls) => {
    setRole(role)
    const { write } = await setup()
    const client = getClient()
    write.mockRejectedValueOnce(forbidden)
    const tx = client.txFactory.createTxRemoveDoc(core.class.BenchmarkDoc, core.space.Workspace, generateId())

    await expect(client.tx(tx)).resolves.toEqual({})
    expect(addNotification).toHaveBeenCalledTimes(1)
    expect(jest.mocked(addNotification).mock.calls[0][0]).toBe(title)
    expect(write).toHaveBeenCalledTimes(transportCalls)
  })
})
