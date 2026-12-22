// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { PersonId, Ref } from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import type { TaskType } from '@hcengineering/task'
import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'
import { ScriptTarget, transpileModule } from 'typescript'
import { runInNewContext } from 'vm'
import { normalizeIssueTitle } from '../issue-title'

const issueClass = 'tracker:class:Issue'
const attachmentClass = 'attachment:class:Attachment'
const person = 'account:member' as PersonId
const space = 'project' as Ref<Project>
const missingAcknowledgement = new Error('Missing acknowledgement')

type SaveOutcome = 'acknowledged' | 'lost' | 'failed' | 'duplicate' | 'forbidden'

export type IssueCreate = Pick<Issue, '_id' | 'space' | 'createdBy' | 'title' | 'identifier' | 'parents'>
type AttachmentCreate = Pick<Attachment, '_id' | 'attachedTo' | 'file'>

export interface IssueWorkspace {
  issues: IssueCreate[]
  attachments: AttachmentCreate[]
  outcomes: SaveOutcome[]
  writes: number
  nextId: number
  waitForCopy?: () => Promise<void>
  beforeCommit?: (issue: IssueCreate) => void
}

export function createWorkspace (): IssueWorkspace {
  return { issues: [], attachments: [], outcomes: [], writes: 0, nextId: 0 }
}

export function loadCreateIssueForm (
  workspace: IssueWorkspace,
  restored?: IssueDraft,
  shouldSaveDraft = true
): {
  save: () => Promise<void>
  createAsNew: () => Promise<void>
  object: IssueDraft
  addAttachment: (id: string) => Ref<Attachment>
  closeId: () => Ref<Issue> | undefined
  values: () => string
  kind: Ref<TaskType>
  savedIdentifier: () => string | undefined
  saveChildren: jest.Mock
  deleteCopy: jest.Mock
  draftRemoved: jest.Mock
  stagedAttachments: () => Attachment[]
} {
  const component = readFileSync(join(__dirname, '../components/CreateIssue.svelte'), 'utf8')
  // Use the form's save functions with synthetic clients and UI callbacks, as in the retry fixture.
  const start = component.indexOf('  async function findCreatedIssue(')
  const create = component.indexOf('  async function createIssue(')
  const end = component.indexOf('  async function setParentIssue(', create)
  const source = component.slice(start === -1 ? create : start, end)
  const { outputText } = transpileModule(source, { compilerOptions: { target: ScriptTarget.ES2022 } })

  const generateId = (): string => `generated-${++workspace.nextId}`
  const object =
    restored ??
    ({
      _id: 'draft-id',
      title: 'Keep this title',
      description: '',
      space,
      status: 'status',
      assignee: null,
      parentIssue: undefined,
      labels: [],
      subIssues: []
    } as unknown as IssueDraft)
  const project = { _id: space, identifier: 'TEST' }
  const attachments = new Map<Ref<Attachment>, Attachment>()
  const addAttachment = (id: string): Ref<Attachment> => {
    const file = id as Ref<Attachment>
    attachments.set(file, {
      _id: file,
      _class: attachmentClass as Attachment['_class'],
      attachedTo: object._id,
      attachedToClass: issueClass as Attachment['attachedToClass'],
      collection: 'attachments',
      space,
      modifiedBy: person,
      modifiedOn: 0,
      name: id,
      file: `blob-${id}` as Attachment['file'],
      type: 'text/plain',
      size: 1,
      lastModified: 0
    })
    return file
  }
  const saveChildren = jest.fn()
  const deleteCopy = jest.fn()
  const draftRemoved = jest.fn()
  const denied = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))

  const client = {
    findOne: async (cls: string, query: { _id: string }) =>
      cls === issueClass ? workspace.issues.find((issue) => issue._id === query._id) : project,
    findAll: async (_cls: string, query: { attachedTo: string }) =>
      workspace.attachments.filter((file) => file.attachedTo === query.attachedTo),
    updateDoc: async () => ({ object: { sequence: workspace.writes + 1 } }),
    apply: () => {
      let issue: IssueCreate
      const files: AttachmentCreate[] = []
      const txes: Array<{ objectClass: string, objectId: string }> = []
      const operations = {
        txes,
        notMatch: () => operations,
        getModel: () => ({ findObject: () => undefined }),
        addCollection: async (
          cls: string,
          space: Ref<Project>,
          attachedTo: Ref<Issue>,
          _parentClass: string,
          _collection: string,
          value: IssueCreate | AttachmentCreate,
          id = generateId()
        ) => {
          txes.push({ objectClass: cls, objectId: id })
          if (cls === issueClass && 'title' in value) {
            issue = { ...value, _id: id as Ref<Issue>, space, createdBy: person }
          }
          if (cls === attachmentClass && 'file' in value) {
            files.push({ ...value, _id: id as Ref<Attachment>, attachedTo })
          }
        },
        commit: async () => {
          workspace.writes++
          workspace.beforeCommit?.(issue)
          const outcome = workspace.outcomes.shift()
          if (outcome === 'failed') throw missingAcknowledgement
          if (outcome === 'forbidden') throw denied
          if (outcome === 'duplicate' || workspace.issues.some(({ _id }) => _id === issue._id)) {
            return { result: false }
          }
          workspace.issues.push(issue)
          workspace.attachments.push(...files)
          if (outcome === 'lost') throw missingAcknowledgement
          return { result: true }
        }
      }
      return operations
    }
  }

  const context = {
    object,
    SHA256: (value: string) => createHash('sha256').update(value).digest('hex'),
    TextEncoder,
    attachments,
    generateId,
    get canSave () {
      return normalizeIssueTitle(object.title).length > 0
    },
    _space: space,
    kind: 'kind',
    currentProject: project,
    client,
    me: { primarySocialId: person },
    sourceMessageAttachments: [],
    messageAttachments: [],
    copyMessageAttachments: async (
      _sources: unknown[],
      files: Attachment[],
      description: string,
      _progress: unknown,
      requireAll: boolean
    ) => {
      const copies = requireAll ? files.map((file) => ({ ...file, file: generateId() })) : []
      if (requireAll) await workspace.waitForCopy?.()
      return { attachments: copies, description: description ?? object.description }
    },
    validateIssueDraftAssignees: jest.fn(),
    core: { space: { Space: 'space' } },
    tracker: {
      class: { Issue: issueClass, Project: 'tracker:class:Project' },
      ids: { NoParent: 'no-parent' },
      string: { IssueCreated: 'created', CreatedOne: 'created-one', IssueCreationUnconfirmed: 'creation unconfirmed' }
    },
    attachment: { class: { Attachment: attachmentClass } },
    ui: { string: { UnableToSaveChanges: 'unable to save' } },
    getDuplicateIssueCustomFields: () => ({ attributes: {}, mixins: new Map() }),
    fillIssueDefaults: jest.fn(),
    fillDefaults: jest.fn(),
    createIssueTypeMixinDefaults: jest.fn(),
    docCreateManager: { commit: jest.fn(), getAnalyticsProps: jest.fn() },
    hierarchy: {},
    duplicateSource: undefined,
    parentIssue: undefined,
    relatedTo: undefined,
    isEmptyMarkup: (value: string) => value === '',
    makeCollabId: jest.fn(),
    createMarkup: async () => 'markup',
    descriptionBox: {
      getAttachments: () => Array.from(attachments.values()),
      createAttachments: async (id: Ref<Issue>, op: ReturnType<typeof client.apply>) => {
        for (const [fileId, file] of attachments) {
          await op.addCollection(attachmentClass, space, id, issueClass, 'attachments', file, fileId)
        }
      },
      completeAttachments: () => {
        attachments.clear()
      },
      removeDraft: jest.fn(),
      replaceDraftAttachments: (files: Attachment[]) => {
        attachments.clear()
        for (const file of files) attachments.set(file._id, file)
      },
      setContent: jest.fn()
    },
    subIssuesComponent: { save: saveChildren },
    addNotification: jest.fn(),
    translate: async (label: string) => label,
    $themeStore: { language: 'en' },
    IssueNotification: {},
    generateIssueShortLink: jest.fn(),
    normalizeIssueTitle,
    draftController: { save: jest.fn(), remove: draftRemoved },
    empty: {},
    shouldSaveDraft,
    Analytics: { handleEvent: jest.fn(), handleError: jest.fn() },
    TrackerEvents: { IssueCreated: 'created' },
    deleteFile: deleteCopy,
    resetObject: jest.fn(),
    setPlatformStatus: jest.fn(),
    unknownError: jest.fn(),
    Error,
    PlatformError,
    platform
  }

  const form = runInNewContext(
    `let createdIssueId, copyingAttachments, isAssigneeTouched;
    let confirmedIssue, createAsNewRequested = false;
    ${outputText}
    ({
      save: typeof submitIssue === 'function' ? submitIssue : createIssue,
      createAsNew: () => {
        if (typeof requestNewIssue !== 'function') return createIssue()
        let result
        requestNewIssue(() => { result = submitIssue() })
        return result
      },
      values: formValues,
      kind,
      closeId: () => createdIssueId,
      savedIdentifier: () => confirmedIssue?.identifier
    });`,
    context
  ) as {
    save: () => Promise<void>
    createAsNew: () => Promise<void>
    values: () => string
    kind: Ref<TaskType>
    closeId: () => Ref<Issue> | undefined
    savedIdentifier: () => string | undefined
  }
  return {
    ...form,
    object,
    addAttachment,
    saveChildren,
    deleteCopy,
    draftRemoved,
    stagedAttachments: () => Array.from(attachments.values())
  }
}
