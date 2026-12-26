/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Doc, Ref } from '@hcengineering/core'
import platform from '@hcengineering/platform'
import type { TagReference } from '@hcengineering/tags'
import { IssuePriority } from '@hcengineering/tracker'
import type { Issue } from '@hcengineering/tracker'
import SHA256 from 'crypto-js/sha256'
import {
  childDraft,
  type CreateIssueForm,
  draftLabel,
  drafts,
  issueDraft,
  IssueWorkspace,
  openForm,
  resetForms,
  saveIssueDraft
} from './create-issue-form'
import type { LegacyIssueSentContent, StoredIssueSentContent } from '../issue-create-progress'

const childId = 'child' as Ref<Issue>
const childFileId = 'child-file' as Ref<Attachment>
const originalTitle = 'Keep this title'

let workspace: IssueWorkspace

async function openDraft (withChild = false): Promise<CreateIssueForm> {
  saveIssueDraft({ title: originalTitle, subIssues: withChild ? [childDraft(childId)] : [] })
  return await openForm(workspace)
}

/** Fail the first save and store what that request contained only when the second one arrives. */
function storeFirstRequestLate (): void {
  let earlier: Doc[] | undefined
  workspace.beforeCommit = (docs) => {
    if (earlier === undefined) earlier = docs
    else workspace.docs.push(...earlier)
  }
}

describe('create issue after an unconfirmed save', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    workspace = new IssueWorkspace()
  })

  afterEach(() => {
    resetForms()
    jest.restoreAllMocks()
  })

  it('creates exactly one issue when Save is repeated after a lost acknowledgement', async () => {
    const form = await openDraft()
    workspace.outcomes.push('lost')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    expect(workspace.issues).toHaveLength(1)
    expect(form.closedWith()).toBeUndefined()

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(form.closedWith()).toBe(workspace.issues[0]._id)
    expect(workspace.writes).toBe(1)
    expect(issueDraft()).toBeUndefined()
  })

  it('keeps an upload that finishes during submission until the saved issue is confirmed', async () => {
    const form = await openDraft()
    let started: () => void = () => {}
    let finish: () => void = () => {}
    const uploadStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const uploadPending = new Promise<void>((resolve) => {
      finish = resolve
    })
    workspace.waitForUpload = async () => {
      started()
      await uploadPending
    }
    await form.attach('pending.txt')
    await uploadStarted
    workspace.outcomes.push('lost')

    const firstSave = form.save()
    const result = expect(firstSave).rejects.toThrow('Missing acknowledgement')
    await Promise.resolve()
    finish()
    await result

    const files = workspace.files(workspace.issues[0]._id)
    const attempt = issueDraft()?.sent?.at(-1)
    expect(files.map(({ name }) => name)).toEqual(['pending.txt'])
    expect(attempt?.version === 1 ? attempt.attachmentIds : []).toEqual(files.map(({ _id }) => _id))
    expect(form.stagedFiles()).toEqual(['blob-pending.txt'])
    expect(workspace.deletedFiles).toEqual([])

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(workspace.files()).toHaveLength(1)
    expect(workspace.writes).toBe(1)
    expect(issueDraft()).toBeUndefined()
  })

  it('confirms the saved issue and its sub-issues when a draft is reopened', async () => {
    const form = await openDraft(true)
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    form.destroy()

    const reopened = await openForm(workspace)
    await reopened.save()

    expect(workspace.writes).toBe(1)
    expect(reopened.closedWith()).toBe(workspace.issues[0]._id)
    expect(drafts()).not.toHaveProperty('child_attachments')
  })

  it.each([
    ['unversioned', false],
    ['unversioned', true],
    ['preview', false],
    ['preview', true]
  ])('reads a restored %s retry entry and does not assume its sub-issues were saved: %s', async (format, withChild) => {
    const form = await openDraft(withChild)
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    form.destroy()
    const [saved] = workspace.issues
    const { sent, subIssues, _id, ...draft } = issueDraft() ?? {}
    const fields = Object.entries(draft)
      .filter(([key, value]) => value !== undefined && key !== 'attachments')
      .sort(([left], [right]) => (left > right ? 1 : -1))
    const values = JSON.stringify([saved.kind, fields])
    const common = {
      id: saved._id,
      project: saved.space,
      title: saved.title,
      identifier: saved.identifier,
      kind: saved.kind,
      description: saved.description,
      sourceAttachments: [],
      copiedAttachments: []
    }
    const unversioned: LegacyIssueSentContent = { ...common, values, attachments: [], copiedDescription: '' }
    const preview: StoredIssueSentContent = {
      ...common,
      version: 1,
      fingerprint: SHA256(values).toString(),
      attachmentIds: []
    }
    saveIssueDraft({ ...draft, _id, subIssues, sent: [format === 'preview' ? preview : unversioned] })

    const reopened = await openForm(workspace)
    if (withChild) {
      await expect(reopened.save()).rejects.toThrow('IssueSavedDraftChanged')
      expect(reopened.savedIssueLink()).toContain(saved.identifier)
    } else {
      await reopened.save()
      expect(reopened.closedWith()).toBe(saved._id)
    }
    expect(workspace.writes).toBe(1)
  })

  describe('with labels', () => {
    async function openLabeledDraft (): Promise<CreateIssueForm> {
      saveIssueDraft({
        labels: [draftLabel('parent-label')],
        subIssues: [{ ...childDraft(childId), labels: [draftLabel('child-label')] }]
      })
      return await openForm(workspace)
    }

    it('confirms an unchanged retry once every label is stored', async () => {
      const form = await openLabeledDraft()
      workspace.outcomes.push('lost')
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')

      await form.save()

      expect(workspace.labels()).toEqual([
        [workspace.issues[0]._id, 'parent-label'],
        [childId, 'child-label']
      ])
      expect(form.closedWith()).toBe(workspace.issues[0]._id)
      expect(workspace.writes).toBe(1)
    })

    it.each(['parent-label', 'child-label'])(
      'keeps the draft and links the saved issue when its %s was not stored',
      async (lost) => {
        const form = await openLabeledDraft()
        workspace.outcomes.push('lost')
        workspace.lose = (doc) => (doc as TagReference).tag === lost
        await expect(form.save()).rejects.toThrow('Missing acknowledgement')
        expect(workspace.labels()).toHaveLength(1)

        await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')

        expect(form.savedIssueLink()).toContain(workspace.issues[0].identifier)
        expect(form.closedWith()).toBeUndefined()
        expect(issueDraft()?.labels).toHaveLength(1)
        expect(issueDraft()?.subIssues[0].labels).toHaveLength(1)
        expect(workspace.issues).toHaveLength(1)
        expect(workspace.children(workspace.issues[0]._id)).toHaveLength(1)
        expect(workspace.writes).toBe(1)
      }
    )
  })

  it('recognizes the original save after a second lost acknowledgement', async () => {
    const form = await openDraft()
    workspace.outcomes.push('failed', 'failed')
    storeFirstRequestLate()
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(form.closedWith()).toBe(workspace.issues[0]._id)
    expect(workspace.writes).toBe(2)
  })

  it('retries an actual failed create and attaches the outstanding file', async () => {
    const form = await openDraft()
    await form.attach('staged')
    workspace.outcomes.push('failed', 'forbidden')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await expect(form.save()).rejects.toThrow(platform.status.Forbidden)
    expect(workspace.docs).toEqual([])
    expect(form.closedWith()).toBeUndefined()

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(workspace.files().map(({ file, attachedTo }) => [file, attachedTo])).toEqual([
      ['blob-staged', workspace.issues[0]._id]
    ])
  })

  it.each(['duplicate', 'forbidden'] as const)('confirms a matching issue after a %s response', async (outcome) => {
    const form = await openDraft()
    workspace.outcomes.push('failed', outcome)
    storeFirstRequestLate()
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(form.closedWith()).toBe(workspace.issues[0]._id)
  })

  it('does not present an issue of another author as the saved one', async () => {
    const form = await openDraft()
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    workspace.issues[0].createdBy = 'account:other' as Issue['createdBy']

    await expect(form.save()).rejects.toThrow('IssueCreationUnconfirmed')
    expect(form.savedIssueLink()).toBeUndefined()
    expect(form.offersNewIssue()).toBe(false)
    expect(form.closedWith()).toBeUndefined()
  })

  it.each(['title', 'attachment', 'sub-issue', 'sub-issue attachment'] as const)(
    'keeps the draft and links the saved issue when its %s differs from the submission',
    async (part) => {
      const form = await openDraft(true)
      await form.attach('staged')
      workspace.outcomes.push('lost')
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')
      const [saved] = workspace.issues
      if (part === 'title') saved.title = 'Different title'
      const missing = {
        title: undefined,
        attachment: saved._id,
        'sub-issue': undefined,
        'sub-issue attachment': childId
      }
      workspace.docs = workspace.docs.filter(
        (doc) => (doc as Attachment).attachedTo !== missing[part] || (doc as Attachment).file === undefined
      )
      if (part === 'sub-issue') workspace.docs = workspace.docs.filter(({ _id }) => _id !== childId)

      await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')

      expect(form.savedIssueLink()).toContain(saved.identifier)
      expect(form.closedWith()).toBeUndefined()
      expect(issueDraft()?.subIssues).toHaveLength(1)
      expect(workspace.writes).toBe(1)
    }
  )

  it.each(['description', 'attachment', 'sub-issue'] as const)(
    'keeps an edited %s in the draft after an earlier save',
    async (part) => {
      const form = await openDraft(true)
      workspace.outcomes.push('lost')
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')

      if (part === 'description') await form.setDescription('Updated description')
      if (part === 'attachment') await form.attach('new')
      if (part === 'sub-issue') await form.raiseChildPriority(childId)

      await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')
      expect(workspace.writes).toBe(1)
      expect(form.closedWith()).toBeUndefined()
      expect(form.savedIssueLink()).toContain(workspace.issues[0].identifier)
      if (part === 'sub-issue') expect(issueDraft()?.subIssues[0].priority).toBe(IssuePriority.Urgent)
    }
  )

  it('preserves edits made while a successful save is in flight', async () => {
    const form = await openDraft()
    workspace.beforeCommit = () => {
      void form.setTitle('Edited while saving')
    }

    await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')

    expect(workspace.issues[0].title).toBe(originalTitle)
    expect(form.title()).toBe('Edited while saving')
    expect(form.savedIssueLink()).toContain(workspace.issues[0].identifier)
    expect(form.closedWith()).toBeUndefined()
  })

  it('creates a separate issue with its own sub-issues and files only after the explicit action', async () => {
    const form = await openDraft(true)
    await form.attach('staged')
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.setTitle('Edited title')
    await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')
    await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')
    expect(workspace.writes).toBe(1)
    await form.createAsNew()

    expect(workspace.issues.map(({ title }) => title)).toEqual([originalTitle, 'Edited title'])
    const [original, separate] = workspace.issues
    expect(separate._id).not.toBe(original._id)
    expect(form.closedWith()).toBe(separate._id)
    for (const { _id } of [original, separate]) {
      expect(workspace.files(_id)).toHaveLength(1)
      expect(workspace.children(_id).map(({ title }) => title)).toEqual(['Title of child'])
      expect(workspace.files(workspace.children(_id)[0]._id)).toHaveLength(1)
    }
    expect(new Set(workspace.docs.map(({ _id }) => _id)).size).toBe(workspace.docs.length)
    expect(new Set(workspace.files().map(({ file }) => file)).size).toBe(4)
    expect(workspace.deletedFiles).toEqual([])
    expect(Object.keys(drafts()).filter((id) => id.endsWith('_attachments'))).toEqual([])
  })

  it('refuses to create a separate issue if the saved issue becomes unreadable', async () => {
    const form = await openDraft()
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await form.setTitle('Edited title')
    await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')
    workspace.docs = []

    await expect(form.createAsNew()).rejects.toThrow('IssueCreationUnconfirmed')
    expect(workspace.writes).toBe(1)
    expect(form.savedIssueLink()).toBeUndefined()
  })

  it('keeps the dialog open with the original files if the draft becomes invalid while files are copied', async () => {
    const form = await openForm(workspace, false)
    await form.setTitle(originalTitle)
    await form.attach('original')
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await form.setTitle('Edited title')
    await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')
    workspace.waitForCopy = async () => {
      await form.setTitle('')
    }

    await expect(form.createAsNew()).rejects.toThrow('IssueSavedDraftChanged')

    expect(form.closedWith()).toBeUndefined()
    expect(form.title()).toBe('')
    expect(form.stagedFiles()).toEqual(['blob-original'])
    expect(workspace.deletedFiles).toEqual([expect.stringMatching(/^copy-/)])
    expect(workspace.writes).toBe(1)
  })

  it('keeps files that the saved issue owns when the draft drops them or the dialog closes', async () => {
    const form = await openDraft(true)
    await form.attach('staged')
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.removeFile('blob-staged')
    await expect(form.save()).rejects.toThrow('IssueSavedDraftChanged')
    form.destroy()

    expect(workspace.files()).toHaveLength(2)
    expect(workspace.deletedFiles).toEqual([])
    expect(drafts()).toHaveProperty('child_attachments')
  })

  it('keeps a removed file while an earlier request that contains it is unresolved', async () => {
    const form = await openDraft(true)
    await form.attach('staged')
    workspace.outcomes.push('failed')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.removeFile('blob-staged')
    await form.save()

    expect(workspace.files().map(({ file }) => file)).toEqual(['blob-child'])
    expect(workspace.deletedFiles).toEqual([])
  })

  it('stores no copy of a submitted description in the retry history', async () => {
    const form = await openDraft()
    await form.setDescription('Distinct description content')
    workspace.outcomes.push('failed')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    const sent = issueDraft()?.sent
    expect(sent).toHaveLength(1)
    expect(sent?.[0]).not.toHaveProperty('values')
    expect(sent?.[0]).not.toHaveProperty('copiedDescription')
  })

  it('stops sending changed drafts once five attempts are unresolved', async () => {
    const form = await openDraft()
    workspace.outcomes.push(...Array<'failed'>(6).fill('failed'))

    for (let i = 0; i < 5; i++) {
      await form.setTitle(`Attempt ${i}`)
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    }
    await form.setTitle('Another changed attempt')
    await expect(form.save()).rejects.toThrow('IssuePendingAttemptLimit')
    expect(workspace.writes).toBe(5)
  })
})

describe('create issue when saving a sub-issue file fails', () => {
  let form: CreateIssueForm

  beforeEach(async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    workspace = new IssueWorkspace()
    workspace.reject = ({ _id }) => _id === childFileId
    form = await openDraft(true)
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    workspace.reject = undefined
  })

  afterEach(() => {
    resetForms()
    jest.restoreAllMocks()
  })

  function expectCompleteIssues (count: number): void {
    expect(workspace.issues).toHaveLength(count)
    for (const { _id } of workspace.issues) {
      const children = workspace.children(_id)
      expect(children).toHaveLength(1)
      expect(workspace.files(children[0]._id)).toHaveLength(1)
    }
  }

  it('stores a sub-issue edit made before the retry', async () => {
    await form.raiseChildPriority(childId)
    await form.save()

    expect(workspace.children(workspace.issues[0]._id)[0].priority).toBe(IssuePriority.Urgent)
    expectCompleteIssues(1)
  })

  it('never leaves an issue without its sub-issues when the parent is edited before the retry', async () => {
    await form.setTitle('Edited title')
    await form.save().catch(() => {})
    if (form.offersNewIssue()) await form.createAsNew().catch(() => {})

    expectCompleteIssues(1)
    expect(workspace.issues[0].title).toBe('Edited title')
    expect(form.closedWith()).toBe(workspace.issues[0]._id)
  })

  it('creates nothing twice on an unchanged retry', async () => {
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await form.save()

    expectCompleteIssues(1)
    expect(workspace.files()).toEqual([expect.objectContaining({ _id: childFileId, attachedTo: childId })])
  })
})
