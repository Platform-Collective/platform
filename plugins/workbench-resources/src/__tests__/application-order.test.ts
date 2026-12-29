// SPDX-License-Identifier: EPL-2.0

import core, { type Ref } from '@hcengineering/core'
import { type Asset, type IntlString } from '@hcengineering/platform'
import workbench, { type Application } from '@hcengineering/workbench'
import { applicationGroup, moveApplication, orderedApplications } from '../application-order'

function application (alias: string, position?: Application['position'], order?: number): Application {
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
    position,
    order
  }
}

const inbox = application('inbox', 'top', 100)
const tracker = application('tracker', undefined, 20)
const recruit = application('recruit', undefined, 10)
const admin = application('admin', 'bottom')
const legal = application('legal', 'bottom')
const apps = [admin, tracker, recruit, inbox, legal]

function aliases (applications: Application[]): string[] {
  return applications.map((app) => app.alias)
}

it('assigns applications to their existing groups', () => {
  expect(applicationGroup(inbox)).toBe('top')
  expect(applicationGroup(tracker)).toBe('mid')
  expect(applicationGroup(admin)).toBe('bottom')
})

it('moves applications only within their groups and restores model order on reset', () => {
  expect(moveApplication(apps, undefined, inbox, 'down')).toBeUndefined()
  expect(moveApplication(apps, undefined, recruit, 'up')).toBeUndefined()

  const reordered = moveApplication(apps, undefined, legal, 'first')
  expect(aliases(orderedApplications(apps, reordered))).toEqual(['inbox', 'recruit', 'tracker', 'legal', 'admin'])
  expect(moveApplication(apps, reordered, legal, 'up')).toBeUndefined()
  expect(aliases(orderedApplications(apps, undefined))).toEqual(['inbox', 'recruit', 'tracker', 'admin', 'legal'])
})

it('keeps groups contiguous when reading a saved order', () => {
  const order = [legal._id, tracker._id, inbox._id, admin._id, recruit._id]
  expect(aliases(orderedApplications(apps, order))).toEqual(['inbox', 'tracker', 'recruit', 'legal', 'admin'])
})

it('keeps new applications in their model positions', () => {
  const order = moveApplication(apps, undefined, tracker, 'up')
  const newMiddle = application('new-middle', 'mid', 1)
  const earlyBottom = application('new-early-bottom', 'bottom', 1)
  const lateBottom = application('new-late-bottom', 'bottom', 2)
  const expanded = [lateBottom, ...apps, newMiddle, earlyBottom]

  expect(aliases(orderedApplications(expanded, order))).toEqual([
    'inbox',
    'new-middle',
    'tracker',
    'recruit',
    'new-late-bottom',
    'admin',
    'legal',
    'new-early-bottom'
  ])
})

it('preserves saved positions while an application is unavailable', () => {
  const order = moveApplication(apps, undefined, tracker, 'up')
  const allowed = [tracker, inbox, admin, legal]
  const reordered = moveApplication(allowed, order, legal, 'first')

  expect(aliases(orderedApplications(allowed, reordered))).toEqual(['inbox', 'tracker', 'legal', 'admin'])
  expect(aliases(orderedApplications([...allowed, recruit], reordered))).toEqual([
    'inbox',
    'tracker',
    'recruit',
    'legal',
    'admin'
  ])
})
