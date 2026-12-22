/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import { DraftController } from '@hcengineering/presentation'
import { tick } from 'svelte'
import AttachmentStyledBox from '../components/AttachmentStyledBox.svelte'

const draftId = 'issue-draft' as Ref<Doc>
const issueId = 'issue' as Ref<Doc>
const firstProject = 'first-project' as Ref<Space>
const secondProject = 'second-project' as Ref<Space>
const issueClass = 'tracker:class:Issue' as Ref<Class<Doc>>

jest.mock('@hcengineering/presentation', () => ({
  ...jest.requireActual('../../../../packages/presentation/src/drafts'),
  getClient: () => ({}),
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, callback: (docs: Attachment[]) => void) => callback([]),
    unsubscribe: () => {}
  }),
  deleteFile: jest.fn()
}))
jest.mock('../../../../packages/presentation/src/plugin', () => ({
  __esModule: true,
  default: { metadata: { Draft: 'drafts' } }
}))
jest.mock('@hcengineering/ui', () => ({
  fetchMetadataLocalStorage: (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null'),
  setMetadataLocalStorage: (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))
}))
jest.mock('@hcengineering/text-editor-resources', () => ({
  StyledTextBox: jest.requireActual('../../test/styled-box-editor-stub.svelte').default,
  AttachIcon: {}
}))
jest.mock('../components/AttachmentsGrid.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('svelte/internal').SvelteComponent
}))
jest.mock('@hcengineering/uploader', () => ({ uploadFiles: jest.fn() }))
jest.mock('@hcengineering/text', () => ({ EmptyMarkup: '' }))

function mount (project = firstProject): AttachmentStyledBox {
  return new AttachmentStyledBox({
    target: document.body,
    props: { objectId: draftId, space: project, _class: issueClass, shouldSaveDraft: true, enableAttachments: false }
  })
}

function transaction (): { operations: TxOperations, addCollection: jest.Mock } {
  const addCollection = jest.fn()
  return { operations: { addCollection } as unknown as TxOperations, addCollection }
}

async function stage (box: AttachmentStyledBox, operations: TxOperations): Promise<void> {
  const prepare = box.createAttachments.bind(box) as (id: Ref<Doc>, tx: TxOperations, defer: boolean) => Promise<void>
  await prepare(issueId, operations, true)
}

async function failAndReopen (): Promise<AttachmentStyledBox> {
  const file: Attachment = {
    _id: 'attachment' as Ref<Attachment>,
    _class: 'attachment:class:Attachment' as Attachment['_class'],
    attachedTo: draftId,
    attachedToClass: issueClass,
    collection: 'attachments',
    space: firstProject,
    modifiedOn: 0,
    modifiedBy: 'account:member' as Attachment['modifiedBy'],
    name: 'notes.txt',
    file: 'blob' as Attachment['file'],
    type: 'text/plain',
    size: 5,
    lastModified: 0
  }
  DraftController.save(`${draftId}_attachments`, { [file._id]: file })
  const box = mount()
  try {
    expect(box.getAttachments().map(({ name }) => name)).toEqual(['notes.txt'])
    const first = transaction()
    await stage(box, first.operations)
    expect(first.addCollection).toHaveBeenCalledTimes(1)
    // The enclosing transaction failed before persisting any records.
  } finally {
    box.$destroy()
  }

  return mount()
}

afterEach(() => {
  DraftController.remove(`${draftId}_attachments`)
  document.body.replaceChildren()
})

it('keeps the file visible on reopen and excludes a removed file after changing projects', async () => {
  const box = await failAndReopen()
  try {
    expect(box.getAttachments().map(({ name }) => name)).toEqual(['notes.txt'])
    await box.removeAttachmentById(box.getAttachments()[0]._id)
    box.$set({ space: secondProject })
    await tick()

    const retry = transaction()
    await stage(box, retry.operations)
    expect(retry.addCollection).not.toHaveBeenCalled()
  } finally {
    box.$destroy()
  }
})

it('stages an unchanged file exactly once when retrying a reopened draft', async () => {
  const box = await failAndReopen()
  try {
    const retry = transaction()
    await stage(box, retry.operations)
    expect(retry.addCollection).toHaveBeenCalledTimes(1)
  } finally {
    box.$destroy()
  }
})
