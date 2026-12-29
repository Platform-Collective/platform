/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Employee } from '@hcengineering/contact'
import type { Class, PersonId, Ref } from '@hcengineering/core'
import { TestCasePriority, TestCaseStatus, TestCaseType } from '@hcengineering/test-management'
import type { TestCase, TestProject, TestSuite } from '@hcengineering/test-management'
import { tick } from 'svelte'
import NewTestPlanPanel from '../components/test-plan/NewTestPlanPanel.svelte'

const mockCreateDoc = jest.fn()
const mockCreateMarkup = jest.fn()
const mockUpdateMarkup = jest.fn()
const mockCommit = jest.fn()
const mockSetStatus = jest.fn()
const descriptionTarget = { objectClass: 'plan', objectId: 'new-id', objectAttr: 'description' }
const description = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Check retries"}]}]}'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } }))
jest.mock('@hcengineering/core', () => ({
  default: { string: { Description: 'description' } },
  generateId: () => 'new-id',
  getCurrentAccount: () => ({ primarySocialId: 'author' }),
  makeCollabId: (objectClass: string, objectId: string, objectAttr: string) => ({ objectClass, objectId, objectAttr })
}))
jest.mock('@hcengineering/text', () => ({
  EmptyMarkup: '',
  isEmptyMarkup: (value: string) => value === ''
}))
jest.mock('@hcengineering/test-management', () => ({
  default: {
    class: { TestPlan: 'plan', TestPlanItem: 'item' },
    string: {}
  },
  TestCasePriority: { Low: 0 },
  TestCaseStatus: { Draft: 0 },
  TestCaseType: { Functional: 0 },
  TestManagementEvents: { TestPlanCreated: 'created' }
}))
jest.mock('@hcengineering/attachment-resources', () => ({
  AttachmentStyledBox: jest.requireActual('./fixtures/TestPlanEditor.svelte').default
}))
jest.mock('@hcengineering/panel', () => ({ Panel: jest.requireActual('./fixtures/TestPlanPanel.svelte').default }))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<object>('@hcengineering/platform'),
  setPlatformStatus: (...args: unknown[]) => mockSetStatus(...args)
}))
jest.mock('@hcengineering/presentation', () => ({
  ...jest.requireActual<object>('../../../../packages/presentation/src/createRetry'),
  ActionContext: jest.requireActual('./fixtures/TestPlanPanel.svelte').default,
  createMarkup: (...args: unknown[]) => mockCreateMarkup(...args),
  updateMarkup: (...args: unknown[]) => mockUpdateMarkup(...args),
  getClientWithTxErrors: () => ({
    apply: () => ({ createDoc: mockCreateDoc, addCollection: jest.fn(), commit: mockCommit })
  })
}))
jest.mock('@hcengineering/ui', () => ({
  EditBox: jest.requireActual('./fixtures/TestPlanTitle.svelte').default,
  Label: jest.requireActual('./fixtures/TestPlanPanel.svelte').default,
  ModernButton: jest.requireActual('./fixtures/TestPlanSaveButton.svelte').default
}))
jest.mock('../components/test-plan/NewTestPlanAside.svelte', () =>
  jest.requireActual('./fixtures/TestPlanPanel.svelte')
)
jest.mock('../components/test-case/TestCaseSelector.svelte', () =>
  jest.requireActual('./fixtures/TestPlanPanel.svelte')
)
jest.mock('../navigation', () => ({}))

beforeEach(() => {
  jest.resetAllMocks()
  mockCreateMarkup.mockResolvedValue('saved-markup')
  mockCommit.mockResolvedValue({ result: true })
})

function openPlan (): {
  panel: NewTestPlanPanel
  space: Ref<TestProject>
  save: HTMLButtonElement
  editDescription: (value: string) => Promise<void>
} {
  const target = document.createElement('div')
  const space = 'test-project' as Ref<TestProject>
  const testCase: TestCase = {
    _id: 'case' as Ref<TestCase>,
    _class: 'test-case' as Ref<Class<TestCase>>,
    attachedTo: 'suite' as Ref<TestSuite>,
    attachedToClass: 'test-suite' as Ref<Class<TestSuite>>,
    collection: 'testCases',
    space,
    modifiedOn: 0,
    modifiedBy: 'author' as PersonId,
    name: 'Retry request',
    description: null,
    assignee: 'employee' as Ref<Employee>,
    priority: TestCasePriority.Low,
    status: TestCaseStatus.Draft,
    type: TestCaseType.Functional
  }
  const panel = new NewTestPlanPanel({ target, props: { space, testCases: [testCase] } })

  const title = target.querySelector('input')
  const editor = target.querySelector('textarea')
  const save = target.querySelector('button')
  if (title == null || editor == null || save == null) throw new Error('Missing test plan controls')

  title.value = 'Retry plan'
  title.dispatchEvent(new Event('input'))
  return {
    panel,
    space,
    save,
    editDescription: async (value) => {
      editor.value = value
      editor.dispatchEvent(new Event('input'))
      await tick()
    }
  }
}

async function submit (save: HTMLButtonElement): Promise<void> {
  expect(save.disabled).toBe(false)
  save.click()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

it.each([
  [description, 'saved-markup'],
  ['', null]
])('saves a test plan with description %p', async (content, reference) => {
  const { panel, space, save, editDescription } = openPlan()
  try {
    await editDescription(content)
    await submit(save)

    expect(mockCreateDoc).toHaveBeenLastCalledWith(
      'plan',
      space,
      { name: 'Retry plan', description: reference },
      'new-id'
    )
    if (reference === null) {
      expect(mockCreateMarkup).not.toHaveBeenCalled()
    } else {
      expect(mockCreateMarkup).toHaveBeenCalledWith(descriptionTarget, content)
    }
  } finally {
    panel.$destroy()
  }
})

it('saves the edited description after the transaction rejects the first attempt', async () => {
  mockCommit.mockResolvedValueOnce({ result: false })
  const { panel, space, save, editDescription } = openPlan()
  const edited = description.replace('Check retries', 'Check edited description')
  try {
    await editDescription(description)
    await submit(save)
    expect(mockCommit).toHaveBeenCalledTimes(1)

    await editDescription(edited)
    await submit(save)

    expect(mockCreateMarkup).toHaveBeenCalledTimes(1)
    expect(mockCreateMarkup).toHaveBeenCalledWith(descriptionTarget, description)
    expect(mockUpdateMarkup).toHaveBeenCalledWith(descriptionTarget, edited)
    expect(mockCreateDoc).toHaveBeenLastCalledWith(
      'plan',
      space,
      { name: 'Retry plan', description: 'saved-markup' },
      'new-id'
    )
    expect(mockCommit).toHaveBeenCalledTimes(2)
  } finally {
    panel.$destroy()
  }
})

it('allows editing and retrying after saving the description fails', async () => {
  mockCreateMarkup.mockRejectedValueOnce(new Error('Description write failed'))
  const { panel, space, save, editDescription } = openPlan()
  const edited = description.replace('Check retries', 'Try again')
  const closed = jest.fn()
  panel.$on('close', closed)
  try {
    await editDescription(description)
    await submit(save)
    expect(mockCreateDoc).not.toHaveBeenCalled()
    expect(mockCommit).not.toHaveBeenCalled()
    expect(mockSetStatus).toHaveBeenCalledTimes(1)
    expect(closed).not.toHaveBeenCalled()

    await editDescription(edited)
    await submit(save)
    expect(mockCreateMarkup).toHaveBeenLastCalledWith(descriptionTarget, edited)
    expect(mockCreateDoc).toHaveBeenLastCalledWith(
      'plan',
      space,
      { name: 'Retry plan', description: 'saved-markup' },
      'new-id'
    )
    expect(closed).toHaveBeenCalledTimes(1)
  } finally {
    panel.$destroy()
  }
})
