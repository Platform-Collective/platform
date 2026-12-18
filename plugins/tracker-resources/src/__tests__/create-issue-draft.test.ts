/**
 * @jest-environment jsdom
 */

// SPDX-License-Identifier: EPL-2.0

import core, { ClassifierKind, fillDefaults, Hierarchy, TxFactory } from '@hcengineering/core'
import type { Class, Doc, DocData, Mixin, Ref } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import { DraftController } from '@hcengineering/presentation'
import type { TaskType } from '@hcengineering/task'
import tracker, { IssuePriority } from '@hcengineering/tracker'
import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'
import {
  fillCreateIssueAttributeDefaults,
  getCreateIssueAttributes,
  getCreateIssueAttributeValues,
  setCreateIssueAttributeValue
} from '../create-issue-attributes'
import { fillIssueDefaults, finalizeIssueDefaults } from '../issue-defaults'

jest.mock('@hcengineering/presentation', () => ({
  ...jest.requireActual('../../../../packages/presentation/src/required-value'),
  DraftController: jest.requireActual('../../../../packages/presentation/src/drafts').DraftController
}))

jest.mock('@hcengineering/text', () => ({
  isEmptyMarkup: (value: string) => value.trim() === ''
}))

jest.mock('../../../../packages/presentation/src/plugin', () => ({
  __esModule: true,
  default: { metadata: { Draft: 'test-create-issue-drafts' } }
}))

jest.mock('@hcengineering/ui', () => ({
  fetchMetadataLocalStorage: (id: string) => {
    const value = window.localStorage.getItem(id)
    return value === null ? undefined : JSON.parse(value)
  },
  setMetadataLocalStorage: (id: string, value: unknown) => {
    window.localStorage.setItem(id, JSON.stringify(value))
  }
}))

jest.mock('svelte/store', () => ({
  writable<T> (initial: T) {
    let value = initial
    const subscribers = new Set<(value: T) => void>()
    return {
      subscribe: (subscriber: (value: T) => void) => {
        subscriber(value)
        subscribers.add(subscriber)
        return () => {
          subscribers.delete(subscriber)
        }
      },
      set: (next: T) => {
        value = next
        subscribers.forEach((subscriber) => {
          subscriber(value)
        })
      }
    }
  }
}))

const issueType = 'test:mixin:IssueType' as Ref<Mixin<Doc>>

function createHierarchy (): Hierarchy {
  const hierarchy = new Hierarchy()
  const factory = new TxFactory(core.account.System)
  for (const [_id, parent, kind] of [
    [core.class.Obj, undefined, ClassifierKind.CLASS],
    [core.class.Doc, core.class.Obj, ClassifierKind.CLASS],
    [core.class.AttachedDoc, core.class.Doc, ClassifierKind.CLASS],
    [tracker.class.Issue, core.class.AttachedDoc, ClassifierKind.CLASS],
    [core.class.EnumOf, core.class.Obj, ClassifierKind.CLASS],
    [issueType, tracker.class.Issue, ClassifierKind.MIXIN]
  ] as Array<[Ref<Class<Doc>>, Ref<Class<Doc>> | undefined, ClassifierKind]>) {
    hierarchy.tx(
      factory.createTxCreateDoc(
        kind === ClassifierKind.MIXIN ? core.class.Mixin : core.class.Class,
        core.space.Model,
        { label: 'Test' as IntlString, kind, extends: parent },
        _id
      )
    )
  }
  return hierarchy
}

function addAttribute (hierarchy: Hierarchy, attributeOf: Ref<Class<Doc>>, name: string): void {
  const factory = new TxFactory(core.account.System)
  hierarchy.tx(
    factory.createTxCreateDoc(core.class.Attribute, core.space.Model, {
      name,
      attributeOf,
      label: name as IntlString,
      type: { _class: core.class.EnumOf },
      isCustom: true,
      defaultValue: 'Open'
    })
  )
}

function createDraft (): IssueDraft {
  return {
    _id: 'draft' as Ref<Issue>,
    title: 'Draft',
    description: '',
    kind: 'test:type:Issue' as Ref<TaskType>,
    space: 'project' as Ref<Project>,
    priority: IssuePriority.NoPriority,
    assignee: null,
    component: null,
    milestone: null,
    startDate: null,
    dueDate: null,
    estimation: 0,
    labels: [],
    subIssues: []
  }
}

describe('create issue draft recovery', () => {
  beforeAll(() => {
    global.structuredClone = (value) => JSON.parse(JSON.stringify(value))
  })

  afterEach(() => {
    window.localStorage.clear()
  })

  it('keeps deliberate Issue and task-type clears through serialization without changing untouched defaults', () => {
    const hierarchy = createHierarchy()
    addAttribute(hierarchy, tracker.class.Issue, 'issueEnum')
    addAttribute(hierarchy, issueType, 'taskTypeEnum')
    const issueAttributes = getCreateIssueAttributes(hierarchy)
    const taskTypeAttributes = getCreateIssueAttributes(hierarchy, { targetClass: issueType }).slice(
      issueAttributes.length
    )
    const initial = createDraft()
    fillDefaults(hierarchy, initial, tracker.class.Issue)
    const withDefaults = fillCreateIssueAttributeDefaults(taskTypeAttributes, initial)
    const issueCleared = setCreateIssueAttributeValue(withDefaults, issueAttributes[0], undefined)
    const cleared = setCreateIssueAttributeValue(issueCleared, taskTypeAttributes[0], undefined)
    const controller = new DraftController<IssueDraft>('create-issue-draft')

    try {
      controller.save(cleared, { ...createDraft(), title: '' })
      const serialized = window.localStorage.getItem('test-create-issue-drafts')
      expect(serialized).not.toBeNull()
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'test-create-issue-drafts',
          newValue: serialized,
          storageArea: window.localStorage
        })
      )

      const reopenedController = new DraftController<IssueDraft>('create-issue-draft')
      try {
        const reopened = reopenedController.get()
        expect(reopened).toBeDefined()
        if (reopened === undefined) return

        fillDefaults(hierarchy, reopened, tracker.class.Issue)
        const restored = fillCreateIssueAttributeDefaults(taskTypeAttributes, reopened)
        const issueValues = getCreateIssueAttributeValues(issueAttributes, { ...restored })
        const taskTypeValues = getCreateIssueAttributeValues(taskTypeAttributes, { ...restored })
        const payload = { ...issueValues } as unknown as DocData<Issue>
        fillIssueDefaults(hierarchy, restored, payload)
        finalizeIssueDefaults(hierarchy, restored, payload)

        expect(issueValues).toEqual({})
        expect(taskTypeValues).toEqual({})
        expect(JSON.parse(JSON.stringify(payload))).toEqual({})
      } finally {
        reopenedController.destroy()
      }

      const untouched = createDraft()
      fillDefaults(hierarchy, untouched, tracker.class.Issue)
      const restoredUntouched = fillCreateIssueAttributeDefaults(taskTypeAttributes, untouched)
      expect(
        getCreateIssueAttributeValues([...issueAttributes, ...taskTypeAttributes], { ...restoredUntouched })
      ).toEqual({ issueEnum: 'Open', taskTypeEnum: 'Open' })
    } finally {
      controller.destroy()
    }
  })
})
