/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Blob, Ref } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import type { FileUploadOptions } from '@hcengineering/uploader'
import type * as PresentationDrafts from '@hcengineering/presentation'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import CreateIssue from '../components/CreateIssue.svelte'

const mockShowPopup = jest.fn()
const mockGenerateId = jest.fn()
const mockUploadFiles = jest.fn<Promise<void>, [File[] | FileList, FileUploadOptions]>()
const mockProject = {
  _id: 'project',
  _class: 'tracker:class:Project',
  name: 'Default',
  identifier: 'TEST',
  members: ['account'],
  sequence: 1,
  defaultIssueStatus: 'todo'
}

jest.mock('@hcengineering/analytics', () => ({
  Analytics: { handleError: jest.fn(), handleEvent: jest.fn() }
}))
jest.mock('@hcengineering/activity', () => ({
  __esModule: true,
  default: { backreference: { Update: 'activity:backreference:Update' } }
}))
jest.mock('@hcengineering/attachment', () => ({
  __esModule: true,
  default: { class: { Attachment: 'attachment:class:Attachment' } }
}))
jest.mock('@hcengineering/preference', () => ({
  __esModule: true,
  default: { class: { SpacePreference: 'preference:class:SpacePreference' } }
}))
jest.mock('@hcengineering/tags', () => ({
  __esModule: true,
  default: {
    class: { TagReference: 'tags:class:TagReference' },
    component: { TagsDropdownEditor: 'tags:component:TagsDropdownEditor' },
    icon: { Tags: 'tags:icon:Tags' }
  }
}))
jest.mock('@hcengineering/text-editor', () => ({
  __esModule: true,
  default: { string: { Attach: 'text-editor:string:Attach' } }
}))
jest.mock('@hcengineering/tracker', () => ({
  __esModule: true,
  IssuePriority: { NoPriority: 0 },
  TrackerEvents: {
    IssueCreated: 'tracker.issue.Created',
    IssueSetStatus: 'tracker.issue.SetStatus'
  }
}))
jest.mock('@hcengineering/view', () => ({
  __esModule: true,
  default: { component: { ObjectPresenter: 'view:component:ObjectPresenter' } }
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    class: {
      Issue: 'tracker:class:Issue',
      IssueTemplate: 'tracker:class:IssueTemplate',
      Project: 'tracker:class:Project',
      ProjectTargetPreference: 'tracker:class:ProjectTargetPreference',
      RelatedIssueTarget: 'tracker:class:RelatedIssueTarget'
    },
    icon: { Home: 'home', IssueTemplates: 'templates', Parent: 'parent' },
    ids: { IssueDraft: 'tracker:ids:IssueDraft', NoParent: 'tracker:ids:NoParent' },
    string: {
      AddedReference: 'Added reference',
      Apply: 'Apply',
      CopyingAttachments: 'Copying attachments',
      CreatedOne: 'Created one',
      DueDate: 'Due date',
      IssueCreated: 'Issue created',
      IssueDescriptionPlaceholder: 'Description',
      IssueTitlePlaceholder: 'Title',
      NewIssue: 'New issue',
      NewIssueDialogClose: 'Close',
      NewIssueDialogCloseNote: 'Close draft',
      NoIssueTemplate: 'No template',
      NumberLabels: 'Labels',
      Project: 'Project',
      RelatedTo: 'Related to',
      RemoveParent: 'Remove parent',
      SaveIssue: 'Save issue',
      SetParent: 'Set parent',
      SetStatus: 'Set status',
      TemplateReplace: 'Replace template',
      TemplateReplaceConfirm: 'Replace template?'
    }
  }
}))
jest.mock('@hcengineering/attachment-resources', () => ({
  AttachmentPresenter: jest.requireActual('./CreateIssueAttachmentPresenterStub.svelte').default,
  AttachmentStyledBox: jest.requireActual('../../../attachment-resources/src/components/AttachmentStyledBox.svelte')
    .default
}))
jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  default: jest.requireActual('../../../../foundations/core/packages/core/src/component').default,
  AccountRole: { Guest: 'Guest', ReadOnlyGuest: 'ReadOnlyGuest' },
  SortingOrder: { Ascending: 1, Descending: -1 },
  clone: jest.requireActual('../../../../foundations/core/packages/core/src/clone').clone,
  fillDefaults: jest.fn(),
  generateId: () => mockGenerateId(),
  getCurrentAccount: () => ({ uuid: 'account', role: 'User' }),
  makeCollabId: jest.fn(),
  makeDocCollabId: jest.fn(),
  toIdMap: (docs: Array<{ _id: string }>) => new Map(docs.map((doc) => [doc._id, doc]))
}))
jest.mock('@hcengineering/platform', () => ({
  __esModule: true,
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: () => 'workspace',
  getResource: async () =>
    jest.requireActual('../../../tags-resources/src/components/TagsDropdownEditor.svelte').default,
  getResourceP: () => jest.requireActual('../../../tags-resources/src/components/TagsDropdownEditor.svelte').default,
  setPlatformStatus: jest.fn(),
  translate: async (value: string) => value,
  translateCB: (message: string, params: { count?: number }, _language: string, resolve: (value: string) => void) => {
    resolve(params.count === undefined ? message : `${params.count} label`)
  }
}))
jest.mock('@hcengineering/presentation', () => {
  const { DraftController, MultipleDraftController, draftsStore } = jest.requireActual<typeof PresentationDrafts>(
    '../../../../packages/presentation/src/drafts'
  )
  const hierarchy = {
    getAttribute: () => ({ label: 'Labels', type: { itemLabel: 'Labels' } }),
    isDerived: () => false,
    isMixin: () => false
  }
  return {
    __esModule: true,
    default: { metadata: { WorkspaceUuid: 'workspace' } },
    Card: jest.requireActual('./CreateIssueCardStub.svelte').default,
    DocCreateExtComponent: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte')
      .default,
    DocCreateExtensionManager: { create: () => ({ commit: jest.fn(), getAnalyticsProps: async () => ({}) }) },
    DraftController,
    MultipleDraftController,
    MessageBox: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
    SpaceSelector: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
    createMarkup: jest.fn(),
    createQuery: () => ({
      query: (_class: unknown, _query: unknown, onResult: (values: unknown[]) => void) => {
        if (_class === 'tracker:class:Project') onResult([mockProject])
      },
      unsubscribe: jest.fn()
    }),
    deleteFile: jest.fn(async () => {}),
    draftsStore,
    getMarkup: jest.fn(),
    uploadFile: jest.fn(async () => ({ uuid: 'uploaded-file', metadata: {} })),
    getClient: () => ({
      createDoc: jest.fn(),
      findAll: jest.fn(async () => []),
      findOne: jest.fn(async () => undefined),
      getHierarchy: () => hierarchy,
      getModel: () => ({ findObject: jest.fn(), findAllSync: jest.fn(() => []) })
    })
  }
})
jest.mock('@hcengineering/task', () => ({
  getTaskTypeStates: (kind: string, types: Map<string, { statuses: string[] }>, statuses: Map<string, unknown>) =>
    types
      .get(kind)
      ?.statuses.map((status) => statuses.get(status))
      .filter((status) => status !== undefined) ?? []
}))
jest.mock('@hcengineering/text', () => ({
  EmptyMarkup: '',
  isEmptyMarkup: (value: string) => value === ''
}))
jest.mock('@hcengineering/text-editor-resources', () => ({
  AttachIcon: 'attach',
  StyledTextBox: jest.requireActual('./CreateIssueEditorStub.svelte').default
}))
jest.mock('@hcengineering/uploader', () => ({
  get uploadFiles (): typeof mockUploadFiles {
    return mockUploadFiles
  }
}))
jest.mock('../../../attachment-resources/src/components/AttachmentsGrid.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('@hcengineering/task-resources', () => ({
  TaskKindSelector: jest.requireActual('./CreateIssueTaskKindSelectorStub.svelte').default,
  taskTypeStore: writable(new Map([['kind', { statuses: ['todo', 'done'] }]]))
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  addNotification: jest.fn(),
  Button: jest.requireActual('./CreateIssueLabelButtonStub.svelte').default,
  Chip: jest.requireActual('./CreateIssueChipStub.svelte').default,
  Component: jest.requireActual('../../../../packages/ui/src/components/Component.svelte').default,
  createFocusManager: () => ({ next: jest.fn(), setFocusPos: jest.fn() }),
  DatePresenter: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  EditBox: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  eventToHTMLElement: (event: MouseEvent) => event.currentTarget,
  FocusHandler: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  fetchMetadataLocalStorage: (key: string): unknown => {
    const value = localStorage.getItem(key)
    return value === null ? undefined : JSON.parse(value)
  },
  setMetadataLocalStorage: (key: string, value: unknown): void => {
    localStorage.setItem(key, JSON.stringify(value))
  },
  getPlatformColorDef: () => ({ color: 'rgb(34, 68, 102)' }),
  IconAttachment: 'attachment',
  Label: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  SelectPopup: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  get showPopup (): typeof mockShowPopup {
    return mockShowPopup
  },
  themeStore: writable({ language: 'en', dark: false })
}))
jest.mock('@hcengineering/view-resources', () => ({
  ObjectBox: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  statusStore: writable({
    byId: new Map([
      ['todo', { _id: 'todo', name: 'Todo' }],
      ['done', { _id: 'done', name: 'Done' }]
    ])
  })
}))
jest.mock('../issue-defaults', () => ({ fillIssueDefaults: jest.fn() }))
jest.mock('../issue-title', () => ({
  handleIssueTitleKeyDown: jest.fn(),
  normalizeIssueTitle: (value: string) => value.trim()
}))
jest.mock('../issues', () => ({
  activeComponent: writable(undefined),
  activeMilestone: writable(undefined),
  generateIssueShortLink: jest.fn(),
  updateIssueRelation: jest.fn()
}))
jest.mock('../message-issue', () => ({
  copyMessageAttachments: jest.fn(),
  getCopyableMessageAttachments: () => []
}))
jest.mock('../utils', () => ({ createIssueTypeMixinDefaults: jest.fn() }))
jest.mock('../components/SetParentIssueActionPopup.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/SubIssues.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/duplicate-issue', () => ({
  getDuplicateIssueCustomFields: () => ({ attributes: {}, mixins: new Map() })
}))
jest.mock('../components/components/ComponentSelector.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/AssigneeEditor.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/IssueNotification.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/ParentIssue.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/PriorityEditor.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/StatusEditor.svelte', () => ({
  default: jest.requireActual('../components/issues/StatusEditor.svelte').default
}))
jest.mock('../components/issues/IssueStatusIcon.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/StatusPresenter.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/issues/timereport/EstimationEditor.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/milestones/MilestoneSelector.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('../components/projects/ProjectPresenter.svelte', () => ({
  default: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))

async function finishBatch (files: File[] | FileList, options: FileUploadOptions): Promise<void> {
  for (const file of Array.from(files)) {
    await options.onFileUploaded?.({
      uuid: 'ordinary-upload' as Ref<Blob>,
      file,
      name: file.name,
      type: file.type,
      path: undefined,
      metadata: {}
    })
  }
}

async function settle (): Promise<void> {
  for (let index = 0; index < 10; index++) await tick()
}

function labelButton (target: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(target.querySelectorAll<HTMLButtonElement>('[data-testid="select-label"]')).find(
    (button) => button.closest('#status-editor') === null
  )
}

describe('CreateIssue fields with attachments', () => {
  beforeEach(() => {
    localStorage.clear()
    mockShowPopup.mockReset()
    let generated = 0
    mockGenerateId.mockReset().mockImplementation(() => {
      generated++
      return generated === 1 ? 'new-issue' : `generated-${generated}`
    })
    mockUploadFiles.mockReset().mockImplementation(finishBatch)
    const { DraftController } = jest.requireActual<typeof PresentationDrafts>(
      '../../../../packages/presentation/src/drafts'
    )
    const initialDraft = new DraftController<Record<string, unknown>>('new-issue')
    initialDraft.save({
      _id: 'new-issue',
      title: '',
      description: '',
      kind: 'kind',
      space: 'project',
      status: 'todo',
      priority: 0,
      labels: [],
      subIssues: [],
      attachments: 0,
      estimation: 0
    })
    initialDraft.destroy()
  })

  function pasteImage (target: HTMLElement, name: string): void {
    const file = new File(['image'], name, { type: 'image/png' })
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', {
      value: { files: [file], items: [{ kind: 'file', getAsFile: () => file }] }
    })
    target.querySelector<HTMLElement>('[data-testid="description-editor"]')?.dispatchEvent(paste)
  }

  function attachmentNames (target: HTMLElement): Array<string | undefined> {
    return Array.from(
      target.querySelectorAll('[data-testid="dialog-attachment"]'),
      (element) => element.textContent ?? undefined
    )
  }

  function compareText (a: string | undefined, b: string | undefined): number {
    return (a ?? '').localeCompare(b ?? '')
  }

  async function addLabel (target: HTMLElement): Promise<void> {
    labelButton(target)?.click()
    await settle()
    const selectTag = mockShowPopup.mock.calls.at(-1)?.[4] as
      | ((result: { action: string, tag: { _id: string, title: string, color: number } }) => void)
      | undefined
    expect(selectTag).toBeDefined()
    selectTag?.({ action: 'add', tag: { _id: 'bug', title: 'Bug', color: 1 } })
    await settle()
  }

  it('keeps status and labels selected while an image upload is pending', async () => {
    const target = document.createElement('div')
    document.body.append(target)
    const component = new CreateIssue({
      target,
      props: {
        space: 'project' as Ref<Project>,
        relatedTo: undefined,
        parentIssue: undefined,
        originalIssue: undefined
      }
    })
    let releaseUpload: () => void = () => {}
    try {
      await settle()
      let signalUploadStarted: () => void = () => {}
      const uploadStarted = new Promise<void>((resolve) => {
        signalUploadStarted = resolve
      })
      const pendingUpload = new Promise<void>((resolve) => {
        releaseUpload = resolve
      })
      mockUploadFiles.mockImplementationOnce(async (files, options) => {
        signalUploadStarted()
        await pendingUpload
        await finishBatch(files, options)
      })
      pasteImage(target, 'image.png')
      await uploadStarted

      await addLabel(target)
      expect(labelButton(target)?.textContent).toContain('1 label')

      target.querySelector<HTMLButtonElement>('#status-editor button')?.click()
      await settle()
      const selectStatus = mockShowPopup.mock.calls.at(-1)?.[3] as ((status: string) => Promise<void>) | undefined
      expect(selectStatus).toBeDefined()
      await selectStatus?.('done')
      await settle()
      expect(target.querySelector('#status-editor')?.textContent).toContain('Done')

      releaseUpload()
      await settle()
      expect(attachmentNames(target)).toEqual(['image.png'])
      expect(target.querySelector('#status-editor')?.textContent).toContain('Done')
      expect(labelButton(target)?.textContent).toContain('1 label')

      const drafts = jest.requireActual<typeof PresentationDrafts>('../../../../packages/presentation/src/drafts')
      const draft = new drafts.DraftController<{ status?: string, labels?: unknown[] }>('new-issue').get()
      expect(draft?.status).toBe('done')
      expect(draft?.labels).toHaveLength(1)

      const selectedLabels = '[data-id="create-issue-selected-labels"]'
      expect(target.querySelector(selectedLabels)?.textContent).toContain('Bug')
      target.querySelector<HTMLButtonElement>(`${selectedLabels} button[aria-label="Remove Bug"]`)?.click()
      await settle()
      expect(target.querySelector(selectedLabels)).toBeNull()
      expect(new drafts.DraftController<{ labels?: unknown[] }>('new-issue').get()?.labels).toHaveLength(0)
    } finally {
      releaseUpload()
      component.$destroy()
      target.remove()
    }
  })

  it('keeps draft fields, a label, and two attachments after reopening', async () => {
    const target = document.createElement('div')
    document.body.append(target)
    const drafts = jest.requireActual<typeof PresentationDrafts>('../../../../packages/presentation/src/drafts')
    const issueDraft = new drafts.DraftController<Record<string, unknown>>('new-issue')
    issueDraft.save({
      ...issueDraft.get(),
      title: 'Draft title',
      description: 'Draft description',
      component: 'component-1',
      milestone: 'milestone-1',
      estimation: 2.5
    })
    issueDraft.destroy()
    let component: CreateIssue | undefined = new CreateIssue({
      target,
      props: {
        space: 'project' as Ref<Project>,
        relatedTo: undefined,
        parentIssue: undefined,
        originalIssue: undefined
      }
    })
    try {
      await settle()
      pasteImage(target, 'first.png')
      await settle()
      pasteImage(target, 'second.png')
      await settle()
      expect(attachmentNames(target).sort(compareText)).toEqual(['first.png', 'second.png'])

      const attachmentDraft = new drafts.DraftController<Record<string, { _id: string, name: string, file: string }>>(
        'new-issue_attachments'
      )
      const uploaded = Object.values(attachmentDraft.get() ?? {})
      expect(uploaded.map((file) => file.name).sort(compareText)).toEqual(['first.png', 'second.png'])
      expect(new Set(uploaded.map((file) => file._id)).size).toBe(2)

      await addLabel(target)
      expect(labelButton(target)?.textContent).toContain('1 label')
      expect(issueDraft.get()).toMatchObject({
        title: 'Draft title',
        description: 'Draft description',
        component: 'component-1',
        milestone: 'milestone-1',
        estimation: 2.5,
        attachments: 2
      })
      expect(issueDraft.get()?.labels).toHaveLength(1)

      component.onOutsideClick()
      component.$destroy()
      component = undefined
      issueDraft.destroy()
      attachmentDraft.destroy()

      expect(issueDraft.get()).toMatchObject({
        title: 'Draft title',
        description: 'Draft description',
        component: 'component-1',
        milestone: 'milestone-1',
        estimation: 2.5,
        attachments: 2
      })
      expect(issueDraft.get()?.labels).toHaveLength(1)
      expect(
        Object.values(attachmentDraft.get() ?? {})
          .map((file) => file._id)
          .sort(compareText)
      ).toEqual(uploaded.map((file) => file._id).sort(compareText))

      expect(new drafts.MultipleDraftController('tracker:ids:IssueDraft').getNext()).toBe('new-issue')

      component = new CreateIssue({
        target,
        props: {
          space: 'project' as Ref<Project>,
          relatedTo: undefined,
          parentIssue: undefined,
          originalIssue: undefined
        }
      })
      await settle()
      expect(target.querySelector('[data-testid="description-editor"]')?.textContent).toBe('Draft description')
      expect(attachmentNames(target).sort(compareText)).toEqual(['first.png', 'second.png'])
      expect(labelButton(target)?.textContent).toContain('1 label')
      expect(target.querySelector('#status-editor')?.textContent).toContain('Todo')
      expect(issueDraft.get()).toMatchObject({
        title: 'Draft title',
        description: 'Draft description',
        component: 'component-1',
        milestone: 'milestone-1',
        estimation: 2.5,
        attachments: 2
      })
      expect(issueDraft.get()?.labels).toHaveLength(1)
      expect(
        Object.values(attachmentDraft.get() ?? {})
          .map((file) => file._id)
          .sort(compareText)
      ).toEqual(uploaded.map((file) => file._id).sort(compareText))
    } finally {
      component?.$destroy()
      target.remove()
    }
  })
})
