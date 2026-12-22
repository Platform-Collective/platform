// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import core, { Hierarchy, SocialIdType, TxOperations, TxProcessor } from '@hcengineering/core'
import type { Blob, Client, Doc, Ref, Tx, TxCreateDoc, TxMixin, TxUpdateDoc } from '@hcengineering/core'
import task, { type ProjectType } from '@hcengineering/task'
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

interface PersonFixture {
  _id: string
  name: string
  personUuid: string
}

interface RunImportOptions {
  owner?: string
  persons?: PersonFixture[]
  projectType?: string
  declareProjectType?: boolean
  classicProjectType?: boolean
  defaultProject?: boolean
  defaultProjectMixin?: boolean
  withIssue?: boolean
  failAttachmentUpload?: boolean
  failOnAttachmentErrors?: boolean
  reportError?: jest.Mock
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

const defaultPersons: PersonFixture[] = [
  { _id: 'owner-person', name: 'Owner,Import', personUuid: 'owner-account' },
  { _id: 'member-person', name: 'Member,Import', personUuid: 'member-account' }
]

async function runImport (identities: Identity[], options: RunImportOptions = {}): Promise<ImportResult> {
  const docs: Doc[] = []
  const transactions = options.transactions ?? []
  const status = { _id: tracker.status.Backlog, name: 'Backlog' }
  if (options.defaultProject === true) {
    const defaultProject = {
      _id: tracker.project.DefaultProject,
      _class: tracker.class.Project,
      space: core.space.Space,
      modifiedOn: 0,
      modifiedBy: core.account.System,
      name: 'Existing project',
      private: false,
      description: '',
      members: [],
      owners: [],
      archived: false,
      autoJoin: false,
      identifier: 'OLD',
      sequence: 0,
      defaultIssueStatus: tracker.status.Backlog,
      defaultTimeReportDay: 0,
      type: tracker.ids.ClassingProjectType,
      ...(options.defaultProjectMixin === true ? { [tracker.mixin.ClassicProjectTypeData]: {} } : {})
    }
    docs.push(defaultProject)
  }
  const boundary = {
    findAll: jest.fn(async (_class: Doc['_class']) => {
      if (_class === contact.class.Person) {
        return options.persons ?? defaultPersons
      }
      if (_class === contact.class.SocialIdentity) {
        return identities
      }
      if (_class === tracker.class.IssueStatus) return [status]
      if (_class === tracker.class.Project) return docs.filter((doc) => doc._class === tracker.class.Project)
      return []
    }),
    findOne: jest.fn(async (_class: Doc['_class'], query: { _id?: string }) => {
      if (_class === task.class.ProjectType && query._id === tracker.ids.ClassingProjectType) {
        return options.classicProjectType === false
          ? undefined
          : { _id: tracker.ids.ClassingProjectType, targetClass: tracker.mixin.ClassicProjectTypeData }
      }
      if (_class === task.class.TaskType) return { _id: tracker.taskTypes.Issue }
      if (_class === tracker.class.IssueStatus) return status
      return docs.find((doc) => doc._class === _class && doc._id === query._id)
    }),
    findAllPage: jest.fn(),
    iterateAll: jest.fn(),
    close: jest.fn(),
    domainRequest: jest.fn(),
    searchFulltext: jest.fn(),
    getHierarchy: () => ({
      hasMixin: Hierarchy.hasMixin.bind(Hierarchy),
      isDerived: () => false,
      findDomain: () => undefined,
      getClass: () => ({ icon: undefined })
    }),
    getModel: () => ({ findObject: () => ({ baseClass: tracker.class.Project }) }),
    tx: jest.fn(async (tx: Tx) => {
      transactions.push(tx)
      if (tx._class === core.class.TxCreateDoc) docs.push(TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
      return {}
    })
  }
  const clientBoundary: unknown = boundary
  const client = new TxOperations(clientBoundary as Client, core.account.System)
  const uploader = {
    uploadFile: jest.fn(async () =>
      options.failAttachmentUpload === true
        ? { success: false as const, error: 'Upload failed' }
        : { success: true as const, id: 'attachment' as Ref<Blob> }
    ),
    uploadCollaborativeDoc: jest.fn().mockResolvedValue({ success: true, id: 'markup' as Ref<Blob> }),
    getFileUrl: jest.fn((id: string) => id)
  }
  const importer = new HulyFormatImporter(
    client,
    uploader,
    { log: jest.fn(), error: options.reportError ?? jest.fn() },
    undefined,
    { failOnAttachmentErrors: options.failOnAttachmentErrors }
  )
  const folder = mkdtempSync(join(tmpdir(), 'huly-import-test-'))
  try {
    if (options.projectType !== undefined && options.declareProjectType !== false) {
      writeFileSync(join(folder, 'settings.yaml'), `projectTypes:\n  - name: ${options.projectType}\n`)
    }
    writeFileSync(
      join(folder, 'Imported.yaml'),
      'class: tracker:class:Project\ntitle: Imported\nidentifier: IMP\nprivate: true\nautoJoin: false\n' +
        (options.defaultProject === true ? 'id: tracker:project:DefaultProject\n' : '') +
        (options.projectType !== undefined ? `projectType: ${options.projectType}\n` : '') +
        `owners: [${JSON.stringify(options.owner ?? 'Owner@Example.Test')}]\nmembers: [Import Member]\n`
    )
    mkdirSync(join(folder, 'Imported'))
    if (options.withIssue !== false) {
      writeFileSync(
        join(folder, 'Imported', '1.Issue.md'),
        '---\nclass: tracker:class:Issue\ntitle: Imported issue\nstatus: Backlog\n---\nExample description\n' +
          (options.failAttachmentUpload === true ? '\n[Attachment](attachment.txt)\n' : '')
      )
    }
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

test('resolves an existing display name containing @ without requiring an email identity', async () => {
  const persons: PersonFixture[] = [
    { _id: 'owner-person', name: 'Owner@Example.Test', personUuid: 'owner-account' },
    defaultPersons[1]
  ]
  const { docs } = await runImport([], { persons })
  expect(docs.find((doc) => doc._class === tracker.class.Project)).toMatchObject({
    private: true,
    owners: ['owner-account']
  })
})

test('rejects a name and verified email collision before creating a private project', async () => {
  const persons: PersonFixture[] = [
    { _id: 'owner-person', name: 'Owner@Example.Test', personUuid: 'owner-account' },
    defaultPersons[1]
  ]
  const transactions: Tx[] = []
  await expect(runImport([{ ...verified, attachedTo: 'member-person' }], { persons, transactions })).rejects.toThrow(
    'use name: or email: to select an identity'
  )
  expect(
    transactions.some(
      (tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === tracker.class.Project
    )
  ).toBe(false)
})

test.each([
  ['name:Owner@Example.Test', 'owner-account'],
  ['email:owner@example.test', 'member-account']
])('uses the explicit identity selector %s', async (owner, expectedAccount) => {
  const persons: PersonFixture[] = [
    { _id: 'owner-person', name: 'Owner@Example.Test', personUuid: 'owner-account' },
    defaultPersons[1]
  ]
  const { docs } = await runImport([{ ...verified, attachedTo: 'member-person' }], { persons, owner })
  expect(docs.find((doc) => doc._class === tracker.class.Project)).toMatchObject({
    private: true,
    owners: [expectedAccount]
  })
})

test.each(['name', 'email'])(
  'rejects a literal name and %s selector resolving to different accounts in either query order',
  async (mode) => {
    const owner = mode === 'name' ? 'name:Alex' : 'email:alex@example.test'
    const literalPerson: PersonFixture = {
      _id: 'literal-person',
      name: owner,
      personUuid: 'literal-account'
    }
    const selectedPerson: PersonFixture = {
      _id: 'selected-person',
      name: 'Alex',
      personUuid: 'selected-account'
    }
    const identities: Identity[] =
      mode === 'email' ? [{ ...verified, value: 'alex@example.test', attachedTo: selectedPerson._id }] : []

    for (const persons of [
      [literalPerson, selectedPerson],
      [selectedPerson, literalPerson]
    ]) {
      const transactions: Tx[] = []
      await expect(
        runImport(identities, { persons: [...persons, defaultPersons[1]], owner, transactions })
      ).rejects.toThrow(`literal name and ${mode} selector resolve to different accounts`)
      expect(transactions).toHaveLength(0)
    }
  }
)

test.each(['name', 'email'])('rejects an ambiguous %s selector even when the literal is unique', async (mode) => {
  const owner = mode === 'name' ? 'name:Alex' : 'email:alex@example.test'
  const literal: PersonFixture = { _id: 'literal', name: owner, personUuid: 'literal-account' }
  const first: PersonFixture = { _id: 'first', name: 'Alex', personUuid: 'first-account' }
  const second: PersonFixture = { _id: 'second', name: 'Alex', personUuid: 'second-account' }
  const identities: Identity[] =
    mode === 'email'
      ? [first, second].map((person) => ({ ...verified, value: 'alex@example.test', attachedTo: person._id }))
      : []
  for (const persons of [
    [literal, first, second],
    [second, first, literal]
  ]) {
    for (const orderedIdentities of [identities, [...identities].reverse()]) {
      const transactions: Tx[] = []
      await expect(
        runImport(orderedIdentities, { persons: [...persons, defaultPersons[1]], owner, transactions })
      ).rejects.toThrow(`Ambiguous account for ${mode}: ${mode === 'name' ? 'Alex' : 'alex@example.test'}`)
      expect(transactions).toHaveLength(0)
    }
  }
})

test('preserves a unique literal display name beginning with name:', async () => {
  const literalPerson: PersonFixture = {
    _id: 'literal-person',
    name: 'name:Alex',
    personUuid: 'literal-account'
  }
  const { docs } = await runImport([], {
    persons: [literalPerson, defaultPersons[1]],
    owner: 'name:Alex'
  })
  expect(docs.find((doc) => doc._class === tracker.class.Project)).toMatchObject({
    owners: ['literal-account']
  })
})

test.each(['name', 'email'])('accepts a literal and %s selector resolving to the same account', async (mode) => {
  const owner = mode === 'name' ? 'name:Alex' : 'email:alex@example.test'
  const persons: PersonFixture[] = [
    { _id: 'literal', name: owner, personUuid: 'same-account' },
    { _id: 'selected', name: 'Alex', personUuid: 'same-account' },
    defaultPersons[1]
  ]
  const identities: Identity[] =
    mode === 'email' ? [{ ...verified, value: 'alex@example.test', attachedTo: 'selected' }] : []
  const { docs } = await runImport(identities, { persons, owner })
  expect(docs.find((doc) => doc._class === tracker.class.Project)).toMatchObject({ owners: ['same-account'] })
})

test('accepts a unique email-prefixed literal when the selector has no match', async () => {
  const owner = 'email:alex@example.test'
  const persons: PersonFixture[] = [{ _id: 'literal', name: owner, personUuid: 'literal-account' }, defaultPersons[1]]
  const { docs } = await runImport([], { persons, owner })
  expect(docs.find((doc) => doc._class === tracker.class.Project)).toMatchObject({ owners: ['literal-account'] })
})

test('rejects an ambiguous prefixed literal even when its selector is unique', async () => {
  const persons: PersonFixture[] = [
    { _id: 'literal1', name: 'name:Alex', personUuid: 'first-account' },
    { _id: 'literal2', name: 'name:Alex', personUuid: 'second-account' },
    { _id: 'selected', name: 'Alex', personUuid: 'selected-account' },
    defaultPersons[1]
  ]
  const transactions: Tx[] = []
  await expect(runImport([], { persons, owner: 'name:Alex', transactions })).rejects.toThrow(
    'Ambiguous account for name: name:Alex'
  )
  expect(transactions).toHaveLength(0)
})

test('uses a name selector when no literal display name contains its prefix', async () => {
  const selectedPerson: PersonFixture = {
    _id: 'selected-person',
    name: 'Alex',
    personUuid: 'selected-account'
  }
  const { docs } = await runImport([], {
    persons: [selectedPerson, defaultPersons[1]],
    owner: 'name:Alex'
  })
  expect(docs.find((doc) => doc._class === tracker.class.Project)).toMatchObject({
    owners: ['selected-account']
  })
})

test.each([
  { description: 'literal name', owner: 'Import Owner' },
  { description: 'explicit name selector', owner: 'name:Import Owner' }
])('rejects ambiguous private project ownership by $description in either query order', async ({ owner }) => {
  const duplicateOwners: PersonFixture[] = [
    { _id: 'owner-person', name: 'Owner,Import', personUuid: 'owner-account' },
    { _id: 'duplicate-owner-person', name: 'Owner,Import', personUuid: 'duplicate-owner-account' }
  ]
  for (const persons of [duplicateOwners, [...duplicateOwners].reverse()]) {
    const transactions: Tx[] = []
    await expect(runImport([], { persons: [...persons, defaultPersons[1]], owner, transactions })).rejects.toThrow(
      'Ambiguous account for name: Import Owner'
    )
    expect(
      transactions.some(
        (tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === tracker.class.Project
      )
    ).toBe(false)
  }
})

test('passes a declared project type through the folder import and uses its targetClass', async () => {
  const { docs, transactions } = await runImport([verified], { projectType: 'Custom' })
  const project = docs.find((doc) => doc._class === tracker.class.Project)
  const projectType = docs.find((doc): doc is ProjectType => doc._class === task.class.ProjectType)
  expect(projectType).toMatchObject({ name: 'Custom' })
  expect(project).toMatchObject({ type: projectType?._id })
  const projectMixin = transactions.find(
    (tx): tx is TxMixin<Doc, Doc> =>
      tx._class === core.class.TxMixin && (tx as TxMixin<Doc, Doc>).objectId === project?._id
  )
  expect(projectMixin).toMatchObject({
    objectClass: tracker.class.Project,
    mixin: projectType?.targetClass
  })
  expect(projectType?.targetClass).not.toBe(tracker.mixin.ClassicProjectTypeData)
})

test('rejects an explicitly unknown project type before writing', async () => {
  const transactions: Tx[] = []
  await expect(
    runImport([verified], { projectType: 'Missing', declareProjectType: false, transactions })
  ).rejects.toThrow('Referenced project type Missing not found')
  expect(transactions).toHaveLength(0)
})

test('applies a declared project type when updating the default project', async () => {
  const { docs, transactions } = await runImport([verified], {
    projectType: 'Custom',
    defaultProject: true,
    withIssue: false
  })
  const projectType = docs.find((doc) => doc._class === task.class.ProjectType)
  const update = transactions.find(
    (tx): tx is TxUpdateDoc<Doc> =>
      tx._class === core.class.TxUpdateDoc && (tx as TxUpdateDoc<Doc>).objectId === tracker.project.DefaultProject
  )
  expect(update).toMatchObject({
    objectClass: tracker.class.Project,
    operations: { type: projectType?._id }
  })
  expect(transactions).toContainEqual(
    expect.objectContaining({
      _class: core.class.TxMixin,
      objectId: tracker.project.DefaultProject,
      objectClass: tracker.class.Project,
      mixin: (projectType as ProjectType).targetClass
    })
  )
})

test('repairs a missing project type mixin when a repeated import keeps the same type', async () => {
  const { transactions } = await runImport([verified], {
    defaultProject: true,
    withIssue: false
  })
  const projectMixins = transactions.filter(
    (tx): tx is TxMixin<Doc, Doc> =>
      tx._class === core.class.TxMixin && (tx as TxMixin<Doc, Doc>).objectId === tracker.project.DefaultProject
  )
  expect(projectMixins).toHaveLength(1)
  expect(projectMixins[0]).toMatchObject({
    objectClass: tracker.class.Project,
    mixin: tracker.mixin.ClassicProjectTypeData
  })
})

test('does not duplicate an existing project type mixin during a repeated import', async () => {
  const { transactions } = await runImport([verified], {
    defaultProject: true,
    defaultProjectMixin: true,
    withIssue: false
  })
  expect(
    transactions.some(
      (tx) => tx._class === core.class.TxMixin && (tx as TxMixin<Doc, Doc>).objectId === tracker.project.DefaultProject
    )
  ).toBe(false)
})

test('fails before creating a project when its classic project type does not exist', async () => {
  const transactions: Tx[] = []
  await expect(runImport([verified], { classicProjectType: false, transactions })).rejects.toThrow(
    `Project type not found for "Imported": ${tracker.ids.ClassingProjectType}`
  )
  expect(
    transactions.some(
      (tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === tracker.class.Project
    )
  ).toBe(false)
})

test('rejects after an attachment upload failure when the caller asks for it', async () => {
  await expect(runImport([verified], { failAttachmentUpload: true, failOnAttachmentErrors: true })).rejects.toThrow(
    '1 failed attachment(s): attachment.txt'
  )
})

test('only logs an attachment upload failure by default', async () => {
  const reportError = jest.fn()
  const { docs } = await runImport([verified], { failAttachmentUpload: true, reportError })
  expect(docs.some((doc) => doc._class === tracker.class.Issue)).toBe(true)
  expect(reportError).toHaveBeenCalledWith('Failed to upload attachment file: attachment.txt', 'Upload failed')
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
