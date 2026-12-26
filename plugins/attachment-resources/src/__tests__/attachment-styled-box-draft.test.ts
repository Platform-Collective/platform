/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import { deleteFile, DraftController } from '@hcengineering/presentation'
import { tick } from 'svelte'
import EditorHostComponent from './fixtures/styled-box-host.svelte'

const draftId = 'issue-draft' as Ref<Doc>
const issueId = 'issue' as Ref<Doc>
const firstProject = 'first-project' as Ref<Space>
const secondProject = 'second-project' as Ref<Space>
const issueClass = 'tracker:class:Issue' as Ref<Class<Doc>>

jest.mock('@hcengineering/presentation', () => ({
  ...jest.requireActual('../../../../packages/presentation/src/drafts'),
  getClient: () => ({}),
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, onDocuments: (docs: Attachment[]) => void) => {
      onDocuments([])
    },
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
  setMetadataLocalStorage: (key: string, value: unknown) => {
    localStorage.setItem(key, JSON.stringify(value))
  }
}))
jest.mock('@hcengineering/text-editor-resources', () => ({
  StyledTextBox: jest.requireActual<{ default: object }>('../../test/styled-box-editor-stub.svelte').default,
  AttachIcon: {}
}))
jest.mock('../components/AttachmentsGrid.svelte', () => ({
  __esModule: true,
  default: jest.requireActual<{ SvelteComponent: object }>('svelte/internal').SvelteComponent
}))
jest.mock('@hcengineering/uploader', () => ({ uploadFiles: jest.fn() }))
jest.mock('@hcengineering/text', () => ({ EmptyMarkup: '' }))

interface DraftEditor {
  createAttachments: (id: Ref<Doc>, operations: TxOperations) => Promise<void>
  getAttachments: () => Attachment[]
  removeDraft: (removeFiles: boolean) => void
  replaceDraftAttachments?: (files: Attachment[]) => void
}

interface EditorHost {
  editor: () => DraftEditor
  $set: (props: { space?: Ref<Space>, retainDraftUploads?: boolean }) => void
  $destroy: () => void
}

function mount (): EditorHost {
  return new EditorHostComponent({
    target: document.body,
    props: { objectId: draftId, space: firstProject, issueClass }
  }) as unknown as EditorHost
}

function transaction (): { operations: TxOperations, addCollection: jest.Mock, commit: jest.Mock } {
  const addCollection = jest.fn()
  const commit = jest.fn()
  return { operations: { addCollection } as unknown as TxOperations, addCollection, commit }
}

async function stage (box: DraftEditor, operations: TxOperations): Promise<void> {
  await box.createAttachments(issueId, operations)
}

async function failAndReopen (): Promise<EditorHost> {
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
  const host = mount()
  try {
    const box = host.editor()
    expect(box.getAttachments().map(({ name }) => name)).toEqual(['notes.txt'])
    const first = transaction()
    await stage(box, first.operations)
    expect(first.addCollection).toHaveBeenCalledTimes(1)
    first.commit.mockRejectedValueOnce(new Error('Write failed before persistence'))
    await expect(first.commit()).rejects.toThrow('Write failed')
  } finally {
    host.$destroy()
  }

  return mount()
}

afterEach(() => {
  DraftController.remove(`${draftId}_attachments`)
  document.body.replaceChildren()
  jest.clearAllMocks()
})

it('keeps the file visible on reopen and excludes a removed file after changing projects', async () => {
  const host = await failAndReopen()
  try {
    await tick()
    const remove = document.querySelector('button')
    expect(remove?.textContent).toBe('notes.txt')
    remove?.click()
    await tick()
    host.$set({ space: secondProject })
    await tick()
    expect(document.querySelector('button')).toBeNull()

    const retry = transaction()
    await stage(host.editor(), retry.operations)
    expect(retry.addCollection).not.toHaveBeenCalled()
  } finally {
    host.$destroy()
  }
})

it('stages an unchanged file exactly once when retrying a reopened draft', async () => {
  const host = await failAndReopen()
  try {
    const retry = transaction()
    await stage(host.editor(), retry.operations)
    expect(retry.addCollection).toHaveBeenCalledTimes(1)

    host.$set({ retainDraftUploads: true })
    await tick()
    host.editor().removeDraft(true)
    expect(deleteFile).not.toHaveBeenCalled()
  } finally {
    host.$destroy()
  }
})

it('restores independent fork copies once and preserves the earlier submission’s blob', async () => {
  const host = await failAndReopen()
  try {
    const box = host.editor()
    const [original] = box.getAttachments()
    const copy: Attachment = {
      ...original,
      _id: 'copied-attachment' as Ref<Attachment>,
      name: 'copy.txt',
      file: 'copied-blob' as Attachment['file']
    }
    box.replaceDraftAttachments?.([copy])
    await tick()
    expect(Array.from(document.querySelectorAll('button'), (button) => button.textContent)).toEqual(['copy.txt'])

    const fork = transaction()
    await stage(box, fork.operations)
    expect(fork.addCollection).toHaveBeenCalledTimes(1)
    expect(fork.addCollection.mock.calls[0].at(-1)).toBe(copy._id)
    box.removeDraft(true)
    expect(deleteFile).not.toHaveBeenCalledWith(original.file)
  } finally {
    host.$destroy()
  }
})
