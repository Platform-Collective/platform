// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import core, { Hierarchy, SocialIdType, TxOperations, TxProcessor } from '@hcengineering/core'
import type { Blob, Client, Doc, Ref, Tx, TxCreateDoc, TxMixin } from '@hcengineering/core'
import task from '@hcengineering/task'
import tracker from '@hcengineering/tracker'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HulyFormatImporter } from '../huly'

interface Identity {
  type: SocialIdType
  value: string
  attachedTo: string
  verifiedOn?: number | null
  isDeleted?: boolean
}

interface RunImportOptions {
  owner?: string
  projectType?: boolean
  failAttachmentUpload?: boolean
  transactions?: Tx[]
}

interface ImportResult {
  docs: Doc[]
  transactions: Tx[]
}

const verified: Identity = {
  type: SocialIdType.EMAIL,
  value: 'owner@example.test',
  attachedTo: 'owner-person',
  verifiedOn: 1
}

async function runImport (identities: Identity[], options: RunImportOptions = {}): Promise<ImportResult> {
  const docs: Doc[] = []
  const transactions = options.transactions ?? []
  const status = { _id: tracker.status.Backlog, name: 'Backlog' }
  const boundary = {
    findAll: jest.fn(async (_class: Doc['_class']) => {
      if (_class === contact.class.Person) {
        return [
          { _id: 'owner-person', name: 'Owner,Import', personUuid: 'owner-account' },
          { _id: 'member-person', name: 'Member,Import', personUuid: 'member-account' }
        ]
      }
      if (_class === contact.class.SocialIdentity) {
        return identities
      }
      if (_class === tracker.class.IssueStatus) return [status]
      return []
    }),
    findOne: jest.fn(async (_class: Doc['_class']) => {
      if (_class === task.class.ProjectType) {
        return options.projectType === false
          ? undefined
          : { _id: tracker.ids.ClassingProjectType, targetClass: tracker.mixin.ClassicProjectTypeData }
      }
      if (_class === task.class.TaskType) return { _id: tracker.taskTypes.Issue }
      if (_class === tracker.class.IssueStatus) return status
      return docs.find((doc) => doc._class === _class)
    }),
    getHierarchy: () => new Hierarchy(),
    tx: jest.fn(async (tx: Tx) => {
      transactions.push(tx)
      if (tx._class === core.class.TxCreateDoc) docs.push(TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
      return {}
    })
  }
  const client = new TxOperations(boundary as unknown as Client, core.account.System)
  const uploader = {
    uploadFile: jest.fn(async () =>
      options.failAttachmentUpload === true
        ? { success: false as const, error: 'Upload failed' }
        : { success: true as const, id: 'attachment' as Ref<Blob> }
    ),
    uploadCollaborativeDoc: jest.fn().mockResolvedValue({ success: true, id: 'markup' as Ref<Blob> }),
    getFileUrl: jest.fn((id: string) => id)
  }
  const importer = new HulyFormatImporter(client, uploader, { log: jest.fn(), error: jest.fn() })
  const folder = mkdtempSync(join(tmpdir(), 'huly-import-test-'))
  try {
    writeFileSync(
      join(folder, 'Imported.yaml'),
      'class: tracker:class:Project\ntitle: Imported\nidentifier: IMP\nprivate: true\nautoJoin: false\n' +
        `owners: [${options.owner ?? 'Owner@Example.Test'}]\nmembers: [Import Member]\n`
    )
    mkdirSync(join(folder, 'Imported'))
    writeFileSync(
      join(folder, 'Imported', '1.Issue.md'),
      '---\nclass: tracker:class:Issue\ntitle: Imported issue\nstatus: Backlog\n---\nExample description\n' +
        (options.failAttachmentUpload === true ? '\n[Attachment](attachment.txt)\n' : '')
    )
    if (options.failAttachmentUpload === true) {
      writeFileSync(join(folder, 'Imported', 'attachment.txt'), 'attachment contents')
    }
    await importer.importFolder(folder)
    return { docs, transactions }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

test('imports a private project with email owners, named members and a numbered issue', async () => {
  const { docs, transactions } = await runImport([verified])
  const project = docs.find((doc) => doc._class === tracker.class.Project)
  expect(project).toMatchObject({
    private: true,
    autoJoin: false,
    owners: ['owner-account'],
    members: ['member-account']
  })
  expect(docs.find((doc) => doc._class === tracker.class.Issue)).toMatchObject({
    space: project?._id,
    title: 'Imported issue',
    number: 1,
    identifier: 'IMP-1'
  })
  const projectMixin = transactions.find(
    (tx): tx is TxMixin<Doc, Doc> =>
      tx._class === core.class.TxMixin && (tx as TxMixin<Doc, Doc>).objectId === project?._id
  )
  expect(projectMixin).toMatchObject({
    objectClass: tracker.class.Project,
    mixin: tracker.mixin.ClassicProjectTypeData
  })
})

test('fails before creating a project when its project type does not exist', async () => {
  const transactions: Tx[] = []
  await expect(runImport([verified], { projectType: false, transactions })).rejects.toThrow(
    `Project type not found for "Imported": ${tracker.ids.ClassingProjectType}`
  )
  expect(
    transactions.some(
      (tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === tracker.class.Project
    )
  ).toBe(false)
})

test('reports an attachment upload failure through the real folder import', async () => {
  await expect(runImport([verified], { failAttachmentUpload: true })).rejects.toThrow(
    '1 failed attachment(s): attachment.txt'
  )
})

test.each([
  ['an unverified identity', [{ ...verified, verifiedOn: undefined }], /Account not found/],
  ['an identity with a null verification timestamp', [{ ...verified, verifiedOn: null }], /Account not found/],
  ['an identity with a zero verification timestamp', [{ ...verified, verifiedOn: 0 }], /Account not found/],
  ['a deleted identity', [{ ...verified, isDeleted: true }], /Account not found/],
  [
    'an address verified for two accounts',
    [verified, { ...verified, attachedTo: 'member-person' }],
    /Ambiguous account/
  ]
])('refuses to assign an owner from %s', async (_name, identities, message) => {
  await expect(runImport(identities)).rejects.toThrow(message)
})
