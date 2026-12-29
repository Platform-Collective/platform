/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import type * as PresentationDrafts from '@hcengineering/presentation'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import CreateIssue from '../components/CreateIssue.svelte'

let mockGeneratedIds = 0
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
  AttachmentPresenter: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte')
    .default,
  AttachmentStyledBox: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte')
    .default
}))
jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  default: jest.requireActual('../../../../foundations/core/packages/core/src/component').default,
  AccountRole: { Guest: 'Guest', ReadOnlyGuest: 'ReadOnlyGuest' },
  SortingOrder: { Ascending: 1, Descending: -1 },
  clone: jest.requireActual('../../../../foundations/core/packages/core/src/clone').clone,
  fillDefaults: jest.fn(),
  generateId: () => (mockGeneratedIds++ === 0 ? 'new-issue' : `generated-${mockGeneratedIds}`),
  getCurrentAccount: () => ({ uuid: 'account', role: 'User' }),
  makeCollabId: jest.fn(),
  makeDocCollabId: jest.fn(),
  toIdMap: (docs: Array<{ _id: string }>) => new Map(docs.map((doc) => [doc._id, doc]))
}))
jest.mock('@hcengineering/platform', () => ({
  __esModule: true,
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: () => 'workspace',
  setPlatformStatus: jest.fn()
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
    default: { metadata: { WorkspaceUuid: 'workspace' }, string: { Create: 'Create' } },
    Card: jest.requireActual('../../../../packages/presentation/src/components/Card.svelte').default,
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
    draftsStore,
    getMarkup: jest.fn(),
    getClient: () => ({
      createDoc: jest.fn(),
      findAll: jest.fn(async () => []),
      findOne: jest.fn(async () => undefined),
      getHierarchy: () => hierarchy,
      getModel: () => ({ findObject: jest.fn(), findAllSync: jest.fn(() => []) })
    })
  }
})
jest.mock('@hcengineering/text', () => ({
  EmptyMarkup: '',
  isEmptyMarkup: (value: string) => value === ''
}))
jest.mock('@hcengineering/text-editor-resources', () => ({ AttachIcon: 'attach' }))
jest.mock('@hcengineering/task-resources', () => ({
  TaskKindSelector: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  addNotification: jest.fn(),
  Button: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  Chip: jest.requireActual('./CreateIssueChipStub.svelte').default,
  Component: jest.requireActual('./CreateIssueLabelsStub.svelte').default,
  createFocusManager: () => ({ next: jest.fn(), setFocusPos: jest.fn() }),
  DatePresenter: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  EditBox: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  FocusHandler: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  fetchMetadataLocalStorage: (key: string): unknown => {
    const value = localStorage.getItem(key)
    return value === null ? undefined : JSON.parse(value)
  },
  setMetadataLocalStorage: (key: string, value: unknown): void => {
    localStorage.setItem(key, JSON.stringify(value))
  },
  deviceOptionsStore: writable({ isMobile: false }),
  getFocusManager: () => undefined,
  getPlatformColorDef: () => ({ color: 'rgb(34, 68, 102)' }),
  Icon: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  IconAttachment: 'attachment',
  IconBack: 'back',
  IconClose: 'close',
  Label: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  resizeObserver: () => {},
  Scroller: jest.requireActual('./CreateIssueSlotStub.svelte').default,
  Status: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default,
  showPopup: jest.fn(),
  themeStore: writable({ language: 'en', dark: false })
}))
jest.mock('@hcengineering/view-resources', () => ({
  ObjectBox: jest.requireActual('../../../../packages/presentation/src/__tests__/mocks/EmptyMock.svelte').default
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

async function settle (): Promise<void> {
  for (let index = 0; index < 10; index++) await tick()
}

function openDialog (target: HTMLElement): CreateIssue {
  return new CreateIssue({
    target,
    props: {
      space: 'project' as Ref<Project>,
      relatedTo: undefined,
      parentIssue: undefined,
      originalIssue: undefined
    }
  })
}

function chips (target: HTMLElement): string[] {
  return Array.from(
    target.querySelectorAll('[data-id="create-issue-selected-labels"] span'),
    (chip) => chip.textContent ?? ''
  )
}

function savedLabels (): string[] {
  const { DraftController } = jest.requireActual<typeof PresentationDrafts>(
    '../../../../packages/presentation/src/drafts'
  )
  const draft = new DraftController<{ labels?: Array<{ title: string }> }>('new-issue')
  const titles = draft.get()?.labels?.map((label) => label.title) ?? []
  draft.destroy()
  return titles
}

async function click (target: HTMLElement, selector: string): Promise<void> {
  const button = target.querySelector<HTMLButtonElement>(selector)
  if (button === null) throw new Error(`Missing ${selector}`)
  button.click()
  await settle()
}

test('shows the selected labels as chips and removes them from the draft', async () => {
  const target = document.body.appendChild(document.createElement('div'))
  let dialog = openDialog(target)
  await settle()
  expect(target.querySelector('[data-id="create-issue-selected-labels"]')).toBeNull()

  await click(target, '[data-testid="add-Bug"]')
  await click(target, '[data-testid="add-Docs"]')
  expect(chips(target)).toEqual(['Bug', 'Docs'])
  expect(savedLabels()).toEqual(['Bug', 'Docs'])

  await click(target, '[aria-label="Remove Bug"]')
  expect(chips(target)).toEqual(['Docs'])
  expect(target.querySelector('[data-testid="label-count"]')?.textContent).toBe('1')
  expect(savedLabels()).toEqual(['Docs'])

  dialog.onOutsideClick()
  dialog.$destroy()
  dialog = openDialog(target)
  await settle()
  expect(chips(target)).toEqual(['Docs'])

  await click(target, '[aria-label="Remove Docs"]')
  expect(target.querySelector('[data-id="create-issue-selected-labels"]')).toBeNull()
  expect(savedLabels()).toEqual([])
  dialog.$destroy()
  target.remove()
})
