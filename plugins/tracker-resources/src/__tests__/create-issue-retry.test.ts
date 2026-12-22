// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Ref } from '@hcengineering/core'
import platform from '@hcengineering/platform'
import type { IssueDraft } from '@hcengineering/tracker'
import { createWorkspace, loadCreateIssueForm, type IssueCreate } from './create-issue-form'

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
    const file = 'staged' as Ref<Attachment>
    form.attachments.set(file, { _id: file, file: 'blob' } as Attachment)
    workspace.outcomes.push('failed')

    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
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
      const file = 'staged' as Ref<Attachment>
      form.attachments.set(file, { _id: file, file: 'blob' } as Attachment)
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
      if (field === 'attachment') {
        const file = 'new' as Ref<Attachment>
        form.attachments.set(file, { _id: file, file: 'blob' } as Attachment)
      }

      await expect(form.save()).rejects.toThrow()
      expect(workspace.issues).toHaveLength(1)
      expect(form.closeId()).toBeUndefined()
    }
  )

  it('propagates a forbidden response when no issue exists', async () => {
    const workspace = createWorkspace()
    const form = loadCreateIssueForm(workspace)
    workspace.outcomes.push('failed', 'forbidden')
    await expect(form.save()).rejects.toThrow('Missing acknowledgement')
    await expect(form.save()).rejects.toMatchObject({ status: { code: platform.status.Forbidden } })
    expect(workspace.issues).toEqual([])
    expect(form.closeId()).toBeUndefined()
  })
})
