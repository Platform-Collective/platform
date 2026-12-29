// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  DOMAIN_MODEL,
  generateId,
  Hierarchy,
  setCurrentAccount,
  toFindResult,
  TxFactory,
  TxProcessor
} from '@hcengineering/core'
import type { AccountUuid, Client, Doc, Ref, Tx, TxResult } from '@hcengineering/core'
import platform, { addLocation, PlatformError, Severity, Status } from '@hcengineering/platform'
import presentation, { getClient, notifyClientReconnected, setClient } from '@hcengineering/presentation'
import type { PresentationMiddlewareCreator, PresentationMiddlewareFactory } from '@hcengineering/presentation'
import pulse, { type DocumentPresence } from '@hcengineering/pulse'
import { addNotification } from '@hcengineering/ui'
import view, { viewId } from '@hcengineering/view'
import { deletePresence, updatePresence, type PresenceInfo } from '../presence'

const { default: viewResources } = jest.requireActual<{
  default: {
    function: { ReadOnlyAccessMiddleware: PresentationMiddlewareFactory['createPresentationMiddleware'] }
  }
}>('@hcengineering/view-resources/src/plugin')

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/presentation/src/pipeline'),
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
jest.mock('@hcengineering/view-resources/src/components/ReadOnlyNotification.svelte', () => ({}))
jest.mock('@hcengineering/view-resources/src/components/ForbiddenNotification.svelte', () => ({}))

const forbidden = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))

function setRole (role: AccountRole): void {
  setCurrentAccount({
    uuid: 'account' as AccountUuid,
    role,
    primarySocialId: core.account.System,
    socialIds: [],
    fullSocialIds: []
  })
}

function createView (): PresenceInfo {
  return {
    personId: core.employee.System,
    objectId: generateId<Doc>(),
    objectClass: core.class.Doc,
    space: core.space.Workspace
  }
}

async function setup (existingFor?: PresenceInfo): Promise<jest.Mock<Promise<TxResult>, [Tx]>> {
  const write = jest.fn<Promise<TxResult>, [Tx]>().mockResolvedValue({})
  const hierarchy = new Hierarchy()
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue(DOMAIN_MODEL)
  jest.spyOn(hierarchy, 'classHierarchyMixin').mockReturnValue(undefined)
  const factory: PresentationMiddlewareFactory = {
    _id: generateId(),
    _class: presentation.class.PresentationMiddlewareFactory,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    createPresentationMiddleware: viewResources.function.ReadOnlyAccessMiddleware
  }
  const existing =
    existingFor === undefined
      ? []
      : [
          TxProcessor.createDoc2Doc(
            new TxFactory(core.account.System).createTxCreateDoc(
              pulse.class.DocumentPresence,
              existingFor.space,
              {
                objectId: existingFor.objectId as Doc['_id'],
                objectClass: existingFor.objectClass,
                person: existingFor.personId,
                lastActive: 0
              },
              `presence:${existingFor.objectId}:${existingFor.personId}` as Ref<DocumentPresence>
            ),
            false
          )
        ]
  const transport = {
    tx: write,
    getHierarchy: () => hierarchy,
    findAll: async () => toFindResult([factory]),
    findOne: async (_class: Doc['_class'], query: { _id: Ref<Doc> }) => {
      const match = existing.find((doc) => doc._id === query._id)
      return match === undefined ? undefined : { ...match }
    },
    close: async () => {}
  } as unknown as Client
  await setClient(transport)
  return write
}

beforeAll(() => {
  const { ReadOnlyAccessMiddleware } = jest.requireActual<{
    ReadOnlyAccessMiddleware: { create: PresentationMiddlewareCreator }
  }>('@hcengineering/view-resources/src/middleware')
  addLocation(viewId, async () => ({
    default: async () => ({
      function: {
        ReadOnlyAccessMiddleware: ReadOnlyAccessMiddleware.create
      }
    })
  }))
})

beforeEach(() => {
  jest.clearAllMocks()
  setRole(AccountRole.User)
})

it('silences a rejected update and stops further writes for that view', async () => {
  const info = createView()
  const write = await setup(info)
  await updatePresence(info)
  write.mockRejectedValueOnce(forbidden)

  await updatePresence(info)
  await updatePresence(info)
  await deletePresence(info)

  expect(addNotification).not.toHaveBeenCalled()
  expect(write.mock.calls.map(([tx]) => tx._class)).toEqual([core.class.TxUpdateDoc, core.class.TxUpdateDoc])

  await updatePresence({ ...info })
  expect(write).toHaveBeenCalledTimes(3)
})

it('silences a guest whose first presence create is forbidden, then retries on a new client', async () => {
  setRole(AccountRole.Guest)
  const write = await setup()
  const info = createView()
  write.mockRejectedValueOnce(forbidden)

  await updatePresence(info)
  await updatePresence(info)

  expect(addNotification).not.toHaveBeenCalled()
  expect(write).toHaveBeenCalledTimes(1)

  const reconnected = await setup()
  await updatePresence(info)
  expect(reconnected).toHaveBeenCalledTimes(1)
})

it('keeps read-only guest heartbeats quiet and resumes on a role change', async () => {
  setRole(AccountRole.ReadOnlyGuest)
  const write = await setup()
  const info = createView()

  await updatePresence(info)
  await updatePresence(info)

  expect(addNotification).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()

  setRole(AccountRole.User)
  await updatePresence(info)
  expect(write).toHaveBeenCalledTimes(1)
})

it('keeps the permission notice for interactive writes', async () => {
  const write = await setup()
  write.mockRejectedValueOnce(forbidden)

  await getClient().removeDoc(pulse.class.DocumentPresence, core.space.Workspace, generateId())

  expect(addNotification).toHaveBeenCalledTimes(1)
  expect(addNotification).toHaveBeenCalledWith(
    view.string.PermissionWarningTitle,
    view.string.PermissionWarningMessage,
    expect.anything(),
    expect.anything(),
    'info'
  )
})

it.each(['reconnection', 'role change'])('retries a denied heartbeat after %s', async (event) => {
  setRole(AccountRole.Guest)
  const write = await setup()
  const info = createView()
  write.mockRejectedValueOnce(forbidden)

  await updatePresence(info)
  await updatePresence(info)
  expect(write).toHaveBeenCalledTimes(1)

  if (event === 'reconnection') notifyClientReconnected()
  else setRole(AccountRole.User)

  await updatePresence(info)
  expect(write).toHaveBeenCalledTimes(2)
  expect(addNotification).not.toHaveBeenCalled()
})

it('tries the next heartbeat after a connection error', async () => {
  const write = await setup()
  const info = createView()
  const disconnected = new PlatformError(new Status(Severity.ERROR, platform.status.ConnectionClosed, {}))
  write.mockRejectedValueOnce(disconnected)

  await updatePresence(info)
  await updatePresence(info)
  expect(write).toHaveBeenCalledTimes(2)
  expect(addNotification).not.toHaveBeenCalled()
})
