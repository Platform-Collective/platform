// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, type Account, type AccountUuid, type PersonId, type Ref } from '@hcengineering/core'
import { type Asset, type IntlString } from '@hcengineering/platform'
import workbench, { type Application } from '@hcengineering/workbench'
import { resolveStartApplication, type StartApplicationChoices } from '../workspace-navigation'

const person = 'test:person:Owner' as PersonId
const owner: Account = {
  uuid: 'test:account:Owner' as AccountUuid,
  role: AccountRole.Owner,
  primarySocialId: person,
  socialIds: [person],
  fullSocialIds: []
}

function application (alias: string, accessLevel?: AccountRole): Application {
  return {
    _id: alias as Ref<Application>,
    _class: workbench.class.Application,
    alias,
    hidden: false,
    icon: alias as Asset,
    label: alias as IntlString,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    accessLevel
  }
}

const inbox = application('inbox')
const tracker = application('tracker')
const recruit = application('recruit')
const admin = application('admin', AccountRole.Owner)
const apps = [inbox, tracker, recruit, admin]

function choices (patch: Partial<StartApplicationChoices> = {}): StartApplicationChoices {
  return {
    account: owner,
    personal: 'recruit',
    workspace: admin._id,
    deployment: 'tracker',
    hidden: [],
    disabled: [],
    excluded: [],
    ...patch
  }
}

it('prefers a valid personal choice over workspace and deployment defaults', () => {
  expect(resolveStartApplication(apps, choices())?.alias).toBe('recruit')
})

it('uses the workspace default when there is no personal choice', () => {
  expect(resolveStartApplication(apps, choices({ personal: undefined }))?.alias).toBe('admin')
})

it('uses the deployment default when neither personal nor workspace choice exists', () => {
  expect(resolveStartApplication(apps, choices({ personal: undefined, workspace: null }))?.alias).toBe('tracker')
})

it('falls through a hidden personal choice and a disabled workspace default', () => {
  const resolved = resolveStartApplication(
    apps,
    choices({ hidden: [recruit._id], disabled: [admin._id], workspace: admin._id })
  )
  expect(resolved?.alias).toBe('tracker')
})

it.each([
  { personal: 'inbox', workspace: admin._id },
  { personal: undefined, workspace: inbox._id },
  { personal: undefined, workspace: null, deployment: 'inbox' }
])('allows a hidden inbox with a dedicated entry point for explicit choices (%j)', (choice) => {
  const hiddenInbox = { ...inbox, hidden: true }
  expect(resolveStartApplication([hiddenInbox, tracker, admin], choices(choice))).toBe(hiddenInbox)
})

it('only falls back to applications shown in the sidebar', () => {
  const hiddenInbox = { ...inbox, hidden: true }
  const fallback = choices({ personal: undefined, workspace: null, deployment: undefined })
  expect(resolveStartApplication([hiddenInbox, tracker], fallback)).toBe(tracker)
})

it('never selects an excluded or model-hidden application', () => {
  const hiddenTracker = { ...tracker, hidden: true }
  const resolved = resolveStartApplication(
    [inbox, hiddenTracker, recruit, admin],
    choices({ personal: 'tracker', workspace: null, deployment: 'tracker', excluded: ['recruit'] })
  )
  expect(resolved?.alias).toBe('inbox')
})

it('never selects an application unavailable to a guest', () => {
  const guest: Account = { ...owner, role: AccountRole.Guest }
  const resolved = resolveStartApplication(
    apps,
    choices({ account: guest, personal: undefined, workspace: admin._id, deployment: 'admin' })
  )
  expect(resolved?.alias).toBe('inbox')
})

it('returns undefined when no application is visible', () => {
  expect(resolveStartApplication([], choices())).toBeUndefined()
})
