/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import actionRequest, { type ActionRequestReminderSettings } from '@hcengineering/action-request'
import chunter, { type ChatMessageCreatedEvent } from '@hcengineering/chunter'
import contact from '@hcengineering/contact'
import {
  AccountRole,
  setCurrentAccount,
  type AccountUuid,
  type Doc,
  type DocumentQuery,
  type Markup,
  type PersonId,
  type Ref,
  type Space
} from '@hcengineering/core'
import tracker from '@hcengineering/tracker'
import type * as ui from '@hcengineering/ui'
import { tick } from 'svelte'

import ActionRequestInput from '../components/ActionRequestInput.svelte'
import { showActionRequestError, showExcludedRecipients } from '../errors'
import Frame from './PopupFrame.svelte'
import LabelStub from './LabelStub.svelte'

const employees = [
  { _id: 'anna', active: true, personUuid: 'anna-account' },
  { _id: 'ben', active: true, personUuid: 'ben-account' },
  { _id: 'carl', active: false, personUuid: 'carl-account' }
]
const commit = jest.fn(async () => ({ result: true }))
const addCollection = jest.fn(async (..._args: unknown[]) => 'request')
let workspaceReminders: ActionRequestReminderSettings | undefined
const client = {
  getHierarchy: () => ({ isDerived: (actual: string, parent: string) => actual === parent }),
  findOne: jest.fn(async (cls: string) => {
    if (cls === actionRequest.class.WorkspaceActionRequestSettings) return workspaceReminders
    if (cls === contact.class.Person) return { _id: 'requester' }
    return { _id: 'project', private: false, members: ['requester-account', 'anna-account', 'carl-account'] }
  }),
  findAll: jest.fn(async (_cls: string, query: DocumentQuery<Doc>) =>
    employees.filter(({ _id }) => (query._id as unknown as { $in: string[] }).$in.includes(_id))
  ),
  apply: () => ({ addCollection, commit })
}

jest.mock('@hcengineering/presentation', () => ({ getClient: () => client }))
jest.mock('../errors', () => ({ showActionRequestError: jest.fn(), showExcludedRecipients: jest.fn() }))
jest.mock('@hcengineering/ui', () => ({
  tooltip: () => ({ destroy: () => {} }),
  get DropdownLabelsIntl () {
    return Frame
  },
  get NumberInput () {
    return Frame
  },
  get ToggleWithLabel () {
    return Frame
  },
  deviceOptionsStore: jest.requireActual('svelte/store').writable({ minWidth: false }),
  get Toggle () {
    return jest.requireActual<{ default: typeof ui.Toggle }>('../../../../packages/ui/src/components/Toggle.svelte')
      .default
  },
  get DatePresenter () {
    return Frame
  },
  get IconInfo () {
    return Frame
  },
  get Label () {
    return LabelStub
  }
}))

function mention (...ids: string[]): Markup {
  return JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: ids.map((id) => ({
          type: 'reference',
          attrs: { id, objectclass: contact.class.Person, label: id }
        }))
      }
    ]
  })
}

async function settle (): Promise<void> {
  for (let i = 0; i < 20; i++) await tick()
}

const object = { _id: 'issue', _class: tracker.class.Issue, space: 'project' } as unknown as Doc<Space>

interface Composer {
  target: HTMLElement
  send: (message: Markup) => Promise<void>
}

describe('response required composer', () => {
  let cleanup = (): void => {}

  async function compose (content: Markup): Promise<Composer> {
    let created: ((event: ChatMessageCreatedEvent) => void) | undefined
    const target = document.createElement('div')
    document.body.append(target)
    const input = new ActionRequestInput({
      target,
      props: {
        object,
        content,
        onMessageCreated: (handler: (event: ChatMessageCreatedEvent) => void) => {
          created = handler
          return () => {}
        }
      }
    })
    cleanup = () => {
      input.$destroy()
      target.remove()
    }
    await settle()
    target.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click()
    await settle()
    return {
      target,
      send: async (message) => {
        created?.({
          _id: 'comment' as Ref<Doc>,
          _class: chunter.class.ChatMessage,
          space: object.space,
          object,
          message,
          attachments: 0
        } as unknown as ChatMessageCreatedEvent)
        await settle()
      }
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    workspaceReminders = undefined
    setCurrentAccount({
      uuid: 'requester-account' as AccountUuid,
      role: AccountRole.User,
      primarySocialId: 'requester-social' as PersonId,
      socialIds: ['requester-social' as PersonId],
      fullSocialIds: []
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('creates requests for active project members and reports the people it skipped', async () => {
    const content = mention('anna', 'ben', 'carl')
    const { send } = await compose(content)
    await send(content)

    expect(addCollection.mock.calls.map((call) => call[5])).toEqual([
      expect.objectContaining({ assignee: 'anna', viaMention: true, reminderEnabled: false })
    ])
    expect(commit).toHaveBeenCalledTimes(1)
    expect(showExcludedRecipients).toHaveBeenCalledTimes(1)
    expect(showActionRequestError).not.toHaveBeenCalled()
  })

  it('shows the reminder schedule before sending and saves the displayed workspace defaults', async () => {
    workspaceReminders = {
      reminderEnabled: true,
      reminderLimit: 2,
      reminderInterval: 3,
      reminderIntervalUnit: 'hours'
    }
    const content = mention('anna')
    const { target, send } = await compose(content)

    expect(target.textContent).toContain(actionRequest.string.ReminderScheduleHint)
    await send(content)
    expect(addCollection.mock.calls.map((call) => call[5])).toEqual([expect.objectContaining(workspaceReminders)])
  })

  it('creates nothing but still informs the author when nobody mentioned is a project member', async () => {
    const content = mention('ben')
    const { send } = await compose(content)
    await send(content)

    expect(commit).not.toHaveBeenCalled()
    expect(showExcludedRecipients).toHaveBeenCalledTimes(1)
  })

  it('counts only eligible people and shows the hint before sending', async () => {
    const { target } = await compose(mention('anna', 'ben'))

    expect(target.querySelector('.recipients')?.textContent).toContain(`${actionRequest.string.MentionedRecipients}:1`)
    expect(target.querySelector('[role="status"]')?.textContent).toContain(actionRequest.string.RecipientsWithoutAccess)
  })

  it('shows no hint when everyone mentioned can be asked', async () => {
    const content = mention('anna')
    const { target, send } = await compose(content)
    expect(target.querySelector('[role="status"]')).toBeNull()
    await send(content)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(showExcludedRecipients).not.toHaveBeenCalled()
  })
})
