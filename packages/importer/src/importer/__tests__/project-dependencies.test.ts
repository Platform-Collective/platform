// SPDX-License-Identifier: EPL-2.0

import core, {
  Hierarchy,
  TxOperations,
  TxProcessor,
  type Blob,
  type Client,
  type Doc,
  type Ref,
  type TxCreateDoc
} from '@hcengineering/core'
import task from '@hcengineering/task'
import tracker, { type Issue, type IssueRelation } from '@hcengineering/tracker'
import { WorkspaceImporter, type ImportIssue } from '../importer'

test('imports two issues and attaches the predecessor edge to the source issue', async () => {
  const docs: Doc[] = []
  const findOne = jest.fn(async (_class: Doc['_class']) => {
    if (_class === task.class.TaskType) return { _id: 'task-type' }
    if (_class === tracker.class.IssueStatus) return { _id: tracker.status.Backlog }
    return docs.find((doc) => doc._class === _class)
  })
  const boundary = {
    findAll: jest.fn().mockResolvedValue([]),
    findOne,
    getHierarchy: () => new Hierarchy(),
    tx: jest.fn(async (tx: TxCreateDoc<Doc>) => {
      if (tx._class === core.class.TxCreateDoc) docs.push(TxProcessor.createDoc2Doc(tx))
      return {}
    })
  }
  const client = new TxOperations(boundary as unknown as Client, core.account.System)
  const logger = { log: jest.fn(), error: jest.fn() }
  const uploader = {
    uploadFile: jest.fn(),
    uploadCollaborativeDoc: jest.fn().mockResolvedValue({ success: true, id: 'markup' as Ref<Blob> }),
    getFileUrl: jest.fn()
  }
  const issue = (title: string, number: number): ImportIssue => ({
    id: title as Ref<Issue>,
    class: tracker.class.Issue,
    title,
    number,
    status: { name: 'Backlog' },
    descrProvider: async () => '',
    subdocs: []
  })
  const source = issue('Source', 1)
  const target = { ...issue('Target', 2), predecessors: ['TEST-1'] }
  const importer = new WorkspaceImporter(client, logger, uploader, {})

  const projectId = await importer.importProject({
    class: tracker.class.Project,
    identifier: 'TEST',
    title: 'Dependency import',
    private: true,
    docs: [source, target]
  })

  expect(docs.filter((doc) => doc._class === tracker.class.Issue)).toMatchObject([
    { _id: source.id, space: projectId, identifier: 'TEST-1' },
    { _id: target.id, space: projectId, identifier: 'TEST-2' }
  ])
  expect(docs.filter((doc) => doc._class === tracker.class.IssueRelation)).toMatchObject([
    {
      attachedTo: source.id,
      attachedToClass: tracker.class.Issue,
      collection: 'dependencies',
      space: projectId,
      target: target.id,
      kind: 'finish-to-start',
      lag: 0
    } satisfies Partial<IssueRelation>
  ])
  expect(logger.error).not.toHaveBeenCalled()
})
