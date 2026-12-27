// SPDX-License-Identifier: EPL-2.0

import board, { type Board } from '@hcengineering/board'
import core, {
  AccountRole,
  type AccountUuid,
  type AnyAttribute,
  type Class,
  type Client,
  type Data,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  getCurrentAccount,
  type Hierarchy,
  type IdMap,
  matchQuery,
  MeasureMetricsContext,
  ModelDb,
  type PersonId,
  type Ref,
  setCurrentAccount,
  type Space,
  type Status,
  toFindResult,
  toIdMap,
  TxOperations,
  type Tx,
  type TxCreateDoc,
  type TxMixin,
  type TxResult,
  type TxUpdateDoc,
  TxProcessor,
  type WithLookup
} from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import platform, { PlatformError, Severity, Status as PlatformStatus } from '@hcengineering/platform'
import task, { createProjectType, makeDefaultTaskType, type ProjectType, type TaskType } from '@hcengineering/task'
import {
  archiveList,
  getArchivedLists,
  getBoardLists,
  ListEditNotAllowedError,
  restoreList,
  runListChange
} from '@hcengineering/board-resources/src/utils/ListUtils'
import { createModel as createBoardModel } from '../index'
import boardModel from '../plugin'

jest.mock(
  '@hcengineering/view-resources',
  () => ({
    canEditSpace: async (target: Board) => (target.owners ?? []).includes(getCurrentAccount().uuid)
  }),
  { virtual: true }
)

const accountUuid = '00000000-0000-4000-8000-000000000001' as AccountUuid
const editor = 'email:board-lists@example.com' as PersonId
const projectTypeId = 'test:projectType:Boards' as Ref<ProjectType>
const taskTypeId = 'test:taskType:Card' as Ref<TaskType>

function signIn (role: AccountRole): void {
  setCurrentAccount({ uuid: accountUuid, role, primarySocialId: editor, socialIds: [editor], fullSocialIds: [] })
}

/** Keeps documents in memory and applies transactions the way the storage does. */
class MemoryClient implements Pick<Client, 'findAll' | 'findOne' | 'tx' | 'getHierarchy' | 'getModel'> {
  readonly documents = new Map<Ref<Doc>, Doc>()
  readonly sent: Tx[] = []
  rejection: Error | undefined = undefined

  constructor (
    private readonly hierarchy: Hierarchy,
    private readonly model: ModelDb
  ) {}

  getHierarchy (): Hierarchy {
    return this.hierarchy
  }

  getModel (): ModelDb {
    return this.model
  }

  async findOne<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<WithLookup<T> | undefined> {
    return (await this.findAll(_class, query, { ...options, limit: 1 }))[0]
  }

  async findAll<T extends Doc> (
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    const matched: Doc[] = matchQuery(this.list(), query, _class, this.hierarchy)
    return toFindResult(matched.slice(0, options?.limit ?? matched.length) as T[])
  }

  async tx (tx: Tx): Promise<TxResult> {
    if (this.rejection !== undefined) throw this.rejection
    this.sent.push(tx)
    if (tx._class === core.class.TxCreateDoc) {
      const create = tx as TxCreateDoc<Doc>
      this.documents.set(create.objectId, TxProcessor.createDoc2Doc(create))
      return {}
    }
    if (tx._class === core.class.TxUpdateDoc) {
      const update = tx as TxUpdateDoc<Doc>
      TxProcessor.updateDoc2Doc(this.require(update.objectId), update)
      return {}
    }
    if (tx._class === core.class.TxMixin) {
      const mixin = tx as TxMixin<Doc, Doc>
      TxProcessor.updateMixin4Doc(this.require(mixin.objectId), mixin)
      return {}
    }
    throw new Error(`Unsupported transaction ${tx._class}`)
  }

  private list (): Doc[] {
    return Array.from(this.documents.values())
  }

  all<T extends Doc> (_class: Ref<Class<T>>): T[] {
    const docs: Doc[] = matchQuery(this.list(), {}, _class, this.hierarchy)
    return docs as T[]
  }

  require (id: Ref<Doc>): Doc {
    const doc = this.documents.get(id)
    if (doc === undefined) throw new Error(`Document not found: ${id}`)
    return doc
  }
}

interface BoardWorkspace {
  readonly client: TxOperations
  readonly store: MemoryClient
  readonly types: IdMap<ProjectType>
  readonly statuses: IdMap<Status>
}

/**
 * The model documents the workspace is built from: the status categories and the descriptors of the board type
 * and of its card type.
 */
function modelDocuments (txes: Tx[]): Tx[] {
  const classes: Ref<Class<Doc>>[] = [
    core.class.StatusCategory,
    task.class.ProjectTypeDescriptor,
    task.class.TaskTypeDescriptor
  ]
  return txes.filter(
    (tx) => tx._class === core.class.TxCreateDoc && classes.includes((tx as TxCreateDoc<Doc>).objectClass)
  )
}

/** A workspace with the real board model and a board type whose lists the application code creates. */
async function createWorkspace (): Promise<BoardWorkspace> {
  const builder = new Builder()
  createCoreModel(builder)
  createTaskModel(builder)
  createBoardModel(builder)
  const hierarchy = builder.hierarchy
  const model = new ModelDb(hierarchy)
  model.addTxes(new MeasureMetricsContext('board-lists', {}), modelDocuments(builder.getTxes()), false)

  const store = new MemoryClient(hierarchy, model)
  const client = new TxOperations(store as unknown as Client, editor)

  const statusAttribute: AnyAttribute = hierarchy.getAttribute(board.class.Card, 'status')
  const categories = model
    .findAllSync(core.class.StatusCategory, {})
    .filter((category) =>
      [task.statusCategory.UnStarted, task.statusCategory.Active, task.statusCategory.Won].includes(category._id)
    )
  const cardDescriptor = model.findObject(boardModel.descriptors.Card)
  if (cardDescriptor === undefined) throw new Error('Card task type descriptor is missing in the board model')

  await createProjectType(
    client,
    {
      name: 'Boards',
      description: '',
      descriptor: board.descriptors.BoardType,
      roles: 0,
      tasks: [],
      classic: true
    },
    [makeDefaultTaskType(taskTypeId, 'Card', cardDescriptor, statusAttribute, categories)],
    projectTypeId
  )

  return {
    client,
    store,
    types: toIdMap(store.all(task.class.ProjectType)),
    statuses: toIdMap(store.all(core.class.Status))
  }
}

async function createBoard (workspace: BoardWorkspace, id: string): Promise<Board> {
  const boardId = id as Ref<Board>
  const data: Data<Board> = {
    name: id,
    description: '',
    private: false,
    archived: false,
    members: [accountUuid],
    type: projectTypeId
  }
  await workspace.client.createDoc(board.class.Board, core.space.Space, data, boardId)
  return workspace.store.require(boardId) as Board
}

async function addCard (
  workspace: BoardWorkspace,
  space: Ref<Space>,
  status: Ref<Status>,
  title: string
): Promise<void> {
  await workspace.client.addCollection(board.class.Card, space, space, board.class.Board, 'cards', {
    title,
    description: '',
    kind: taskTypeId,
    status,
    startDate: null,
    dueDate: null,
    number: 0,
    rank: '',
    assignee: null,
    identifier: `CARD-${title}`
  })
}

/** The names of the lists of the board type. Without a search those are the lists shown on the board. */
function listNames (workspace: BoardWorkspace, target: Board, search?: string): string[] {
  const lists =
    search === undefined
      ? getBoardLists(target, workspace.types, workspace.statuses)
      : getArchivedLists(target, workspace.types, workspace.statuses, search)
  return lists.map((list) => list.name)
}

/** The names of the lists archived on the board. */
function archivedNames (workspace: BoardWorkspace, target: Board): string[] {
  return listNames(workspace, target, '')
}

function statusNamed (workspace: BoardWorkspace, name: string): Ref<Status> {
  const status = Array.from(workspace.statuses.values()).find((it) => it.name === name)
  if (status === undefined) throw new Error(`Status ${name} is missing`)
  return status._id
}

function storedBoard (workspace: BoardWorkspace, target: Board): Board {
  return workspace.store.require(target._id) as Board
}

describe('lists of a board', () => {
  beforeEach(() => {
    signIn(AccountRole.Maintainer)
  })

  it('hides an archived list from its board only and keeps the cards of the list', async () => {
    const workspace = await createWorkspace()
    const first = await createBoard(workspace, 'test:board:First')
    const second = await createBoard(workspace, 'test:board:Second')
    expect(listNames(workspace, first)).toEqual(['Backlog', 'New state', 'Won'])
    const active = statusNamed(workspace, 'New state')
    const done = statusNamed(workspace, 'Won')
    await addCard(workspace, first._id, active, 'First card')
    await addCard(workspace, second._id, done, 'Second card')
    const cardsBefore = workspace.store.all(board.class.Card).map((card) => ({ ...card }))
    workspace.store.sent.length = 0

    await archiveList(workspace.client, first, active)
    await archiveList(workspace.client, first, done)

    expect(listNames(workspace, first)).toEqual(['Backlog'])
    expect(listNames(workspace, second)).toEqual(['Backlog', 'New state', 'Won'])
    expect(archivedNames(workspace, first)).toEqual(['New state', 'Won'])
    expect(archivedNames(workspace, second)).toEqual([])
    expect(workspace.store.all(board.class.Card)).toEqual(cardsBefore)
    expect(workspace.store.sent).toHaveLength(2)
    expect(workspace.store.sent[0]).toMatchObject({
      _class: core.class.TxUpdateDoc,
      objectClass: board.class.Board,
      objectId: first._id,
      operations: { $push: { archivedStatuses: active } }
    })
  })

  it('finds an archived list in the archive by its name and returns it to the board', async () => {
    const workspace = await createWorkspace()
    const current = await createBoard(workspace, 'test:board:Archive')
    const active = statusNamed(workspace, 'New state')
    const done = statusNamed(workspace, 'Won')
    await archiveList(workspace.client, current, active)
    await archiveList(workspace.client, current, done)

    expect(listNames(workspace, current, '')).toEqual(['New state', 'Won'])
    expect(listNames(workspace, current, 'won')).toEqual(['Won'])
    expect(listNames(workspace, current, 'Backlog')).toEqual([])

    await restoreList(workspace.client, current, active)

    expect(listNames(workspace, current)).toEqual(['Backlog', 'New state'])
    expect(archivedNames(workspace, current)).toEqual(['Won'])
    expect(workspace.store.sent[workspace.store.sent.length - 1]).toMatchObject({
      _class: core.class.TxUpdateDoc,
      objectClass: board.class.Board,
      objectId: current._id,
      operations: { $pull: { archivedStatuses: active } }
    })
  })

  it('archives and restores a list once, whatever is asked again', async () => {
    const workspace = await createWorkspace()
    const current = await createBoard(workspace, 'test:board:Repeated')
    const active = statusNamed(workspace, 'New state')
    workspace.store.sent.length = 0

    await archiveList(workspace.client, current, active)
    await archiveList(workspace.client, current, active)
    expect(storedBoard(workspace, current).archivedStatuses).toEqual([active])

    await restoreList(workspace.client, current, active)
    await restoreList(workspace.client, current, active)
    expect(storedBoard(workspace, current).archivedStatuses).toEqual([])
    expect(workspace.store.sent).toHaveLength(2)
  })

  it('does not write without the right to edit lists and reports the refusal', async () => {
    const workspace = await createWorkspace()
    const current = await createBoard(workspace, 'test:board:Limited')
    const active = statusNamed(workspace, 'New state')
    const done = statusNamed(workspace, 'Won')
    await archiveList(workspace.client, current, done)
    workspace.store.sent.length = 0
    const rejected = jest.fn()
    signIn(AccountRole.User)

    const archived = await runListChange(() => archiveList(workspace.client, current, active), rejected)
    const restored = await runListChange(() => restoreList(workspace.client, current, done), rejected)

    expect([archived, restored]).toEqual([false, false])
    expect(rejected).toHaveBeenCalledTimes(2)
    expect(rejected).toHaveBeenCalledWith(expect.any(ListEditNotAllowedError))
    expect(workspace.store.sent).toHaveLength(0)
    expect(listNames(workspace, current)).toEqual(['Backlog', 'New state'])
  })

  it('lets a board owner archive the last list and restore a destination when every list is archived', async () => {
    const workspace = await createWorkspace()
    const first = await createBoard(workspace, 'test:board:AllArchived')
    const second = await createBoard(workspace, 'test:board:Other')
    first.owners = [accountUuid]
    signIn(AccountRole.User)

    for (const list of getBoardLists(first, workspace.types, workspace.statuses)) {
      await archiveList(workspace.client, first, list._id)
    }

    expect(listNames(workspace, first)).toEqual([])
    expect(archivedNames(workspace, first)).toEqual(['Backlog', 'New state', 'Won'])
    expect(listNames(workspace, second)).toEqual(['Backlog', 'New state', 'Won'])
    const won = statusNamed(workspace, 'Won')
    await addCard(workspace, first._id, won, 'Added by automation')
    await restoreList(workspace.client, first, won)
    expect(listNames(workspace, first)).toEqual(['Won'])
    expect(workspace.store.all(board.class.Card)).toEqual([expect.objectContaining({ space: first._id, status: won })])
  })

  it('reports a write the server rejects and leaves the lists as they were', async () => {
    const workspace = await createWorkspace()
    const current = await createBoard(workspace, 'test:board:Rejected')
    const forbidden = new PlatformError(new PlatformStatus(Severity.ERROR, platform.status.Forbidden, {}))
    const rejected = jest.fn()
    workspace.store.rejection = forbidden

    const archived = await runListChange(
      () => archiveList(workspace.client, current, statusNamed(workspace, 'Won')),
      rejected
    )

    expect(archived).toBe(false)
    expect(rejected).toHaveBeenCalledWith(forbidden)
    expect(listNames(workspace, current)).toEqual(['Backlog', 'New state', 'Won'])
  })

  it('reports nothing when the write goes through', async () => {
    const workspace = await createWorkspace()
    const current = await createBoard(workspace, 'test:board:Accepted')
    const rejected = jest.fn()

    const archived = await runListChange(
      () => archiveList(workspace.client, current, statusNamed(workspace, 'Won')),
      rejected
    )

    expect(archived).toBe(true)
    expect(rejected).not.toHaveBeenCalled()
    expect(archivedNames(workspace, current)).toEqual(['Won'])
  })
})
