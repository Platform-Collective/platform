/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import {
  AccountRole,
  setCurrentAccount,
  type AccountUuid,
  type PersonId,
  type Ref,
  type Space
} from '@hcengineering/core'
import { tick, type SvelteComponent } from 'svelte'
import { writable } from 'svelte/store'
import actionRequest from '@hcengineering/action-request'
import contact from '@hcengineering/contact'
import tracker, { type Issue } from '@hcengineering/tracker'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import Control from './PopupControl.svelte'
import Frame from './PopupFrame.svelte'
import Popup from '../components/CreateActionRequestPopup.svelte'

const commit = jest.fn()
const addCollection = jest.fn(async () => 'request')
const client = {
  getHierarchy: () => ({ isDerived: (actual: string, parent: string) => actual === parent }),
  findOne: jest.fn(async (cls: string) => {
    if (cls === actionRequest.class.WorkspaceActionRequestSettings) {
      return { reminderEnabled: false, reminderInterval: 5, reminderIntervalUnit: 'hours', reminderLimit: 7 }
    }
    if (cls === contact.class.Person) return { _id: 'requester' }
    if (cls === tracker.class.Issue) return { _id: 'issue', _class: cls, space: 'project' }
    return { _id: 'project', private: false, members: ['account'] }
  }),
  findAll: jest.fn(async (cls: string) =>
    cls === contact.mixin.Employee ? [{ _id: 'assignee', active: true, personUuid: 'account' }] : []
  ),
  apply: () => ({ addCollection, commit })
}

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { Create: 'Create', Cancel: 'Cancel' } },
  get Card () {
    return jest.requireActual<{ default: typeof SvelteComponent }>(
      '../../../../packages/presentation/src/components/Card.svelte'
    ).default
  },
  getClient: () => client
}))
jest.mock('../errors', () => ({ showActionRequestError: jest.fn(async () => {}) }))
jest.mock('@hcengineering/contact-resources', () => ({ UserBoxList: Control }))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { string: { SavingChanges: 'Saving' } },
  AdaptiveForm: Frame,
  Scroller: Frame,
  Button: Control,
  DatePresenter: Control,
  NumberInput: Control,
  DropdownLabelsIntl: Frame,
  ToggleWithLabel: Frame,
  Label: Frame,
  Status: Frame,
  deviceOptionsStore: writable({ isMobile: false }),
  resizeObserver: () => ({ destroy: () => {} }),
  onEditorSubmit: () => ({ destroy: () => {} }),
  getFocusManager: () => undefined
}))

async function settle (): Promise<void> {
  for (let i = 0; i < 20; i++) await tick()
}

it.each(['rejected', 'uncertain'])('keeps selection and prevents blind retry after %s commit', async (outcome) => {
  setCurrentAccount({
    uuid: 'requester-account' as AccountUuid,
    role: AccountRole.User,
    primarySocialId: 'requester-social' as PersonId,
    socialIds: ['requester-social' as PersonId],
    fullSocialIds: []
  })
  commit.mockReset()
  addCollection.mockClear()
  if (outcome === 'rejected') commit.mockResolvedValue({ result: false })
  else commit.mockRejectedValue(new Error('Connection lost after commit'))
  const target = document.createElement('div')
  document.body.append(target)
  const message: ChatMessage = {
    _id: 'comment' as Ref<ChatMessage>,
    _class: chunter.class.ChatMessage,
    space: 'project' as Ref<Space>,
    modifiedBy: 'requester-social' as PersonId,
    modifiedOn: 1,
    attachedTo: 'issue' as Ref<Issue>,
    attachedToClass: tracker.class.Issue,
    collection: 'comments',
    message: '<p>Please respond</p>'
  }
  const popup = new Popup({ target, props: { message } })
  const close = jest.fn()
  popup.$on('close', close)
  try {
    await settle()
    const recipients = target.querySelector<HTMLInputElement>('[aria-label="Recipients"]')!
    recipients.value = 'assignee'
    recipients.dispatchEvent(new Event('input', { bubbles: true }))
    const due = target.querySelector<HTMLInputElement>('[aria-label="Due date"]')!
    due.value = '123456789'
    due.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const submit = target.querySelector<HTMLButtonElement>('[data-kind="primary"]')!
    expect(submit.disabled).toBe(false)
    submit.click()
    await settle()
    expect(commit).toHaveBeenCalledTimes(1)
    expect(addCollection.mock.calls[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          assignee: 'assignee',
          dueDate: 123456789,
          reminderEnabled: false,
          reminderInterval: 5,
          reminderIntervalUnit: 'hours',
          reminderLimit: 7
        })
      ])
    )
    expect(close).not.toHaveBeenCalled()
    expect(target.querySelector('form')).not.toBeNull()
    expect(recipients.value).toBe('assignee')
    expect(due.value).toBe('123456789')
    expect(target.querySelector('[role="alert"]')).not.toBeNull()
    expect(submit.disabled).toBe(true)
    submit.click()
    await settle()
    expect(commit).toHaveBeenCalledTimes(1)
  } finally {
    popup.$destroy()
    target.remove()
  }
})
