// SPDX-License-Identifier: EPL-2.0

import platform, { type Status } from '@hcengineering/platform'
import type { IssueDraft } from '@hcengineering/tracker'
import type { IssueCreationDraft } from '../issue-create-progress'
import { createWorkspace, loadCreateIssueForm, type IssueCreate } from './create-issue-form'

const { executeCardAction } = jest.requireActual<{
  executeCardAction: (
    action: () => Promise<void>,
    callbacks: { onClose: () => void, onError: (status: Status) => void, onProcessing: (processing: boolean) => void }
  ) => void
}>('../../../../packages/presentation/src/card-error')

describe('create issue after an unconfirmed save', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => jest.restoreAllMocks())

  it('creates exactly one issue when Save is repeated after a lost acknowledgement', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('lost')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    expect(workspace.issues).toHaveLength(1)
    expect(form.closeId()).toBeUndefined()
    const saved = workspace.issues[0]

    await form.save()

    expect(workspace.issues).toEqual([saved])
    expect(form.closeId()).toBe(saved._id)
    expect(workspace.writes).toBe(1)
  })

  it('confirms the saved issue when a draft is reopened', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    const draft = JSON.parse(JSON.stringify(form.object)) as IssueDraft
    const reopened = loadCreateIssueForm(workspace, draft)
    await reopened.save()

    expect(workspace.issues).toHaveLength(1)
    expect(reopened.closeId()).toBe(workspace.issues[0]._id)
  })

  it('confirms an issue from an unversioned restored retry entry', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    const [saved] = workspace.issues
    const draft: IssueCreationDraft = {
      ...form.object,
      sent: [
        {
          id: saved._id,
          project: saved.space,
          title: saved.title,
          identifier: saved.identifier,
          kind: form.kind,
          description: null,
          values: form.values(),
          attachments: [],
          sourceAttachments: [],
          copiedAttachments: [],
          copiedDescription: form.object.description
        }
      ]
    }

    const reopened = loadCreateIssueForm(workspace, draft)
    await reopened.save()
    expect(reopened.closeId()).toBe(saved._id)
    expect(workspace.writes).toBe(1)
  })

  it('recognizes the original save after a second lost acknowledgement', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('failed', 'failed')
    let earlier: IssueCreate | undefined
    workspace.beforeCommit = (issue) => {
      if (earlier === undefined) earlier = issue
      else workspace.issues.push(earlier)
    }
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(form.closeId()).toBe(workspace.issues[0]._id)
    expect(workspace.writes).toBe(2)
  })

  it('retries an actual failed create and attaches the outstanding file', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    const file = form.addAttachment('staged')
    workspace.outcomes.push('failed', 'forbidden')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    expect(workspace.issues).toEqual([])
    expect(form.closeId()).toBeUndefined()

    await expect(form.save()).rejects.toMatchObject({ status: { code: platform.status.Forbidden } })
    expect(workspace.issues).toEqual([])
    expect(form.closeId()).toBeUndefined()

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(workspace.attachments).toEqual([expect.objectContaining({ _id: file, attachedTo: workspace.issues[0]._id })])
  })

  it.each(['duplicate', 'forbidden'] as const)('confirms a matching issue after a %s response', async (outcome) => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('failed', outcome)
    let earlier: IssueCreate | undefined
    workspace.beforeCommit = (issue) => {
      if (earlier === undefined) earlier = issue
      else workspace.issues.push(earlier)
    }
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    await form.save()

    expect(workspace.issues).toHaveLength(1)
    expect(form.closeId()).toBe(workspace.issues[0]._id)
  })

  it.each(['creator', 'project', 'title', 'attachment'] as const)(
    'leaves a retry open when the saved %s differs from the sent attempt',
    async (field) => {
      const workspace = createWorkspace()
      const form = loadCreateIssueForm(workspace)
      form.addAttachment('staged')
      workspace.outcomes.push('lost')
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')

      const saved = workspace.issues[0]
      if (field === 'creator') saved.createdBy = 'account:other' as typeof saved.createdBy
      if (field === 'project') saved.space = 'other-project' as typeof saved.space
      if (field === 'title') saved.title = 'Different title'
      if (field === 'attachment') workspace.attachments.length = 0

      await expect(form.save()).rejects.toThrow()
      expect(workspace.issues).toHaveLength(1)
      expect(form.saveChildren).not.toHaveBeenCalled()
      expect(form.closeId()).toBeUndefined()
    }
  )

  it.each(['description', 'attachment'] as const)(
    'keeps an edited %s in the draft after an earlier save',
    async (field) => {
      const workspace = createWorkspace()
      const form = loadCreateIssueForm(workspace)
      workspace.outcomes.push('lost')
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')

      if (field === 'description') form.object.description = 'Updated description'
      if (field === 'attachment') form.addAttachment('new')

      await expect(form.save()).rejects.toThrow()
      expect(workspace.issues).toHaveLength(1)
      expect(form.closeId()).toBeUndefined()
      expect(form.savedIdentifier()).toBe(workspace.issues[0].identifier)
    }
  )

  it('preserves edits made while a successful save is in flight', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.beforeCommit = () => {
      form.object.title = 'Edited while saving'
    }

    await form.save().catch(() => {})

    expect(workspace.issues[0].title).toBe('Keep this title')
    expect(form.object.title).toBe('Edited while saving')
    expect(form.savedIdentifier()).toBe(workspace.issues[0].identifier)
    expect(form.closeId()).toBeUndefined()
  })

  it('creates a separate issue and copies staged files only after the explicit new-issue action', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    const originalAttachment = form.addAttachment('staged')
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    form.object.title = 'Edited title'
    await expect(form.save()).rejects.toThrow()
    await expect(form.save()).rejects.toThrow()
    expect(workspace.writes).toBe(1)
    await form.createAsNew().catch(() => {})

    expect(workspace.issues.map((issue) => issue.title)).toEqual(['Keep this title', 'Edited title'])
    expect(workspace.issues[0]._id).not.toBe(workspace.issues[1]._id)
    const [original, copied] = workspace.attachments
    expect(original._id).toBe(originalAttachment)
    expect(copied._id).not.toBe(original._id)
    expect(copied.file).not.toBe(original.file)
    expect(copied.attachedTo).toBe(workspace.issues[1]._id)
  })

  it('refuses to create a separate issue if the saved issue becomes unreadable', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    form.object.title = 'Edited title'
    await expect(form.save()).rejects.toThrow()
    workspace.issues.length = 0

    await expect(form.createAsNew()).rejects.toThrow()
    expect(workspace.writes).toBe(1)
    expect(form.savedIdentifier()).toBeUndefined()
  })

  it('keeps the Card open and retains the original files if the draft becomes invalid during a fork', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace, undefined, false)
    const original = form.addAttachment('original')
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    form.object.title = 'Edited title'
    await expect(form.save()).rejects.toThrow()

    let releaseCopy: () => void = () => {}
    let copyStarted: () => void = () => {}
    const copying = new Promise<void>((resolve) => {
      copyStarted = resolve
    })
    workspace.waitForCopy = async () => {
      copyStarted()
      await new Promise<void>((resolve) => {
        releaseCopy = resolve
      })
    }
    const onClose = jest.fn()
    const onError = jest.fn()
    const finished = new Promise<void>((resolve) => {
      executeCardAction(form.createAsNew, {
        onClose: () => {
          onClose()
          resolve()
        },
        onError: (status) => {
          onError(status)
          resolve()
        },
        onProcessing: () => {}
      })
    })
    await copying
    form.object.title = ''
    releaseCopy()
    await finished

    expect(onClose).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(form.object.title).toBe('')
    expect(form.stagedAttachments().map(({ _id }) => _id)).toEqual([original])
    expect(form.deleteCopy).toHaveBeenCalledTimes(1)
    expect(form.deleteCopy).not.toHaveBeenCalledWith('blob-original')
    expect(workspace.writes).toBe(1)
  })

  it('keeps the confirmed parent draft and its attachments until child work succeeds', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    const original = form.addAttachment('parent-file')
    form.object.subIssues.push({ ...form.object, _id: 'child' as IssueDraft['_id'], subIssues: [] })
    workspace.outcomes.push('lost')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    form.saveChildren.mockRejectedValueOnce(new Error('Child save failed'))

    await expect(form.save()).rejects.toThrow('Child save failed')

    expect(form.draftRemoved).not.toHaveBeenCalled()
    expect(form.stagedAttachments().map(({ _id }) => _id)).toEqual([original])
    expect(form.object.subIssues).toHaveLength(1)
    await form.save()
    expect(workspace.writes).toBe(1)
    expect(workspace.issues).toHaveLength(1)
    expect(form.draftRemoved).toHaveBeenCalledTimes(1)
  })

  it('stores no copy of a submitted description in the retry history', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    form.object.description = 'Distinct description content'
    workspace.outcomes.push('failed')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')

    const { sent } = form.object as IssueDraft & { sent?: unknown[] }
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent)).not.toContain(form.object.description)
  })

  it('stops sending changed drafts once five attempts are unresolved', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push(...Array<'failed'>(6).fill('failed'))

    for (let i = 0; i < 5; i++) {
      form.object.title = `Attempt ${i}`
      await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    }
    form.object.title = 'Another changed attempt'
    await expect(form.save()).rejects.toThrow()
    expect(workspace.writes).toBe(5)
  })
})
