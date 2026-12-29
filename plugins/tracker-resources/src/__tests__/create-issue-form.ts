// SPDX-License-Identifier: EPL-2.0

import attachment from '@hcengineering/attachment'
import type { Attachment } from '@hcengineering/attachment'
import * as core from '@hcengineering/core'
import type { Class, Client, Doc, PersonId, Ref, Tx, TxApplyIf, TxCreateDoc, TxResult } from '@hcengineering/core'
import * as platform from '@hcengineering/platform'
import type { TagReference } from '@hcengineering/tags'
import type { TaskType } from '@hcengineering/task'
import trackerModel, { IssuePriority } from '@hcengineering/tracker'
import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'
import SHA256 from 'crypto-js/sha256'
import { deepEqual } from 'fast-equals'
import { resolve } from 'path'
import { TextEncoder } from 'util'
import type { IssueCreationDraft } from '../issue-create-progress'
import tracker from '../plugin'

// jsdom does not provide it, the dialog uses it to bound the retry history.
globalThis.TextEncoder = TextEncoder

interface MountedForm {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
}
type FormConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedForm

const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
    tick: () => Promise<void>
  }
}

const plugins = resolve(__dirname, '../../..')
const presentationSource = resolve(plugins, '../packages/presentation/src')
const componentsPath = resolve(__dirname, '../components')

export const person = 'account:member' as PersonId
const projectId = 'project' as Ref<Project>
const project = { _id: projectId, identifier: 'TEST', defaultIssueStatus: 'status', members: ['member'] }
const labelClass = 'tags:class:TagReference'
const missingAcknowledgement = new Error('Missing acknowledgement')

type SaveOutcome = 'acknowledged' | 'lost' | 'failed' | 'duplicate' | 'forbidden'

/** An in-memory server that applies each guarded transaction as a whole. */
export class IssueWorkspace {
  docs: Doc[] = []
  outcomes: SaveOutcome[] = []
  writes = 0
  sequence = 0
  /** Fail every guarded transaction that contains a matching document. */
  reject: ((doc: Doc) => boolean) | undefined
  /** Drop matching documents although the rest of their transaction is stored. */
  lose: ((doc: Doc) => boolean) | undefined
  beforeCommit: ((docs: Doc[]) => void) | undefined
  waitForCopy: (() => Promise<void>) | undefined
  waitForUpload: (() => Promise<void>) | undefined
  deletedFiles: string[] = []

  get issues (): Issue[] {
    return this.docs.filter(
      (doc) => doc._class === tracker.class.Issue && (doc as Issue).attachedTo === tracker.ids.NoParent
    ) as Issue[]
  }

  children (parent: Ref<Issue>): Issue[] {
    return this.docs.filter(
      (doc) => doc._class === tracker.class.Issue && (doc as Issue).attachedTo === parent
    ) as Issue[]
  }

  labels (): Array<[owner: Ref<Doc>, tag: string]> {
    return this.docs
      .filter((doc) => doc._class === labelClass)
      .map((doc) => [(doc as TagReference).attachedTo, (doc as TagReference).tag])
  }

  files (issue?: Ref<Issue>): Attachment[] {
    return this.docs.filter(
      (doc) =>
        doc._class === attachment.class.Attachment && (issue === undefined || (doc as Attachment).attachedTo === issue)
    ) as Attachment[]
  }

  matching (_class: Ref<Class<Doc>>, query: Record<string, unknown>): Doc[] {
    return this.docs.filter(
      (doc) =>
        doc._class === _class &&
        Object.entries(query).every(([key, expected]) => {
          const value = (doc as unknown as Record<string, unknown>)[key]
          const options = (expected as { $in?: unknown[] } | undefined)?.$in
          return options !== undefined ? options.includes(value) : value === expected
        })
    )
  }

  async tx (tx: Tx): Promise<TxResult> {
    if (tx._class !== core.default.class.TxApplyIf) {
      const update = tx as Tx & { objectClass?: string, operations?: { $inc?: { sequence?: number } } }
      if (update.objectClass === tracker.class.Project) this.sequence += update.operations?.$inc?.sequence ?? 0
      return { object: { ...project, sequence: this.sequence } }
    }
    const { txes, notMatch } = tx as TxApplyIf
    const docs = txes
      .filter((it) => it._class === core.default.class.TxCreateDoc)
      .map((it) => core.TxProcessor.createDoc2Doc(it as TxCreateDoc<Doc>))
    this.writes++
    this.beforeCommit?.(docs)
    const outcome = this.outcomes.shift()
    if (outcome === 'failed' || docs.some((doc) => this.reject?.(doc) === true)) throw missingAcknowledgement
    if (outcome === 'forbidden') {
      throw new platform.PlatformError(
        new platform.Status(platform.Severity.ERROR, platform.default.status.Forbidden, {})
      )
    }
    const conflict = (notMatch ?? []).some(({ _class, query }) => this.matching(_class, query).length > 0)
    if (outcome === 'duplicate' || conflict) {
      return { success: false, serverTime: 0 }
    }
    this.docs.push(...docs.filter((doc) => this.lose?.(doc) !== true))
    if (outcome === 'lost') throw missingAcknowledgement
    return { success: true, serverTime: 0 }
  }
}

let workspace = new IssueWorkspace()
const store = <T> (value: T): { subscribe: (run: (value: T) => void) => () => void } => ({
  subscribe: (run) => {
    run(value)
    return () => {}
  }
})

const runtime = componentRuntime()
const { evaluate: compileComponent } = runtime
const component = (name: string, source: string): unknown =>
  compileComponent(source, resolve(componentsPath, `Test${name}.svelte`)).default

/** Mount the production dialog, sub-issue list, card and attachment editor. Leaf editors and services are substitutes. */
function loadComponent (): FormConstructor {
  const empty = component('Empty', '<slot />')
  const priority = component(
    'Priority',
    `<script>
      import { createEventDispatcher } from 'svelte'
      export let value
      const dispatch = createEventDispatcher()
    </script>
    <button data-priority={value._id} on:click={() => dispatch('change', ${IssuePriority.Urgent})} />`
  )
  const hierarchy = {
    getAllAttributes: () => new Map(),
    findDomain: () => undefined,
    getAttribute: () => ({}),
    isDerived: () => false,
    isMixin: () => false
  }
  const client = {
    getHierarchy: () => hierarchy,
    getModel: () => ({ findObject: () => undefined }),
    findAll: async (_class: Ref<Class<Doc>>, query: Record<string, unknown>) => workspace.matching(_class, query),
    findOne: async (_class: Ref<Class<Doc>>, query: Record<string, unknown>) => workspace.matching(_class, query)[0],
    tx: async (tx: Tx) => await workspace.tx(tx)
  } as unknown as Client

  const { modules } = runtime
  modules.set('@hcengineering/ui', {
    addNotification: () => {},
    Button: component(
      'Button',
      `<script>
        export let label = undefined
        export let disabled = false
        export let loading = false
      </script>
      <button data-label={label} data-loading={loading} disabled={disabled || loading} on:click />`
    ),
    Component: empty,
    createFocusManager: () => ({ next: () => {}, setFocusPos: () => {} }),
    DatePresenter: empty,
    deviceOptionsStore: store({ isMobile: false }),
    EditBox: component('EditBox', '<script>export let value</script><textarea data-title bind:value on:keydown />'),
    eventToHTMLElement: () => undefined,
    ExpandCollapse: empty,
    fetchMetadataLocalStorage: (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null'),
    FocusHandler: empty,
    getFocusManager: () => undefined,
    IconAttachment: empty,
    IconBack: empty,
    IconCircles: empty,
    IconClose: empty,
    Label: component(
      'Label',
      '<script>export let label; export let params = {}</script><span>{label} {JSON.stringify(params)}</span>'
    ),
    resizeObserver: () => ({}),
    Scroller: empty,
    setMetadataLocalStorage: (key: string, value: unknown) => {
      localStorage.setItem(key, JSON.stringify(value))
    },
    showPopup: () => {},
    Status: component('Status', '<script>export let status</script>{status.code} {status.params?.message}'),
    themeStore: store({ language: 'en' })
  })
  modules.set('fast-equals', { deepEqual })
  modules.set('crypto-js/sha256', { default: SHA256 })
  modules.set(resolve(presentationSource, 'plugin'), { default: { metadata: { Draft: 'drafts' } } })
  modules.set('@hcengineering/core', {
    ...core,
    getCurrentAccount: () => ({ primarySocialId: person, uuid: 'member', role: core.AccountRole.User })
  })
  modules.set('@hcengineering/platform', {
    ...platform,
    setPlatformStatus: async () => {},
    translate: async (label: string) => label
  })
  modules.set('@hcengineering/analytics', { Analytics: { handleEvent: () => {}, handleError: () => {} } })
  modules.set('@hcengineering/tracker', { __esModule: true, ...jest.requireActual('@hcengineering/tracker') })
  modules.set('@hcengineering/attachment', { default: attachment })
  modules.set(resolve(plugins, 'attachment-resources/src/plugin'), { default: attachment })
  modules.set(resolve(__dirname, '../plugin'), { default: tracker })
  modules.set('@hcengineering/task', { getTaskTypeStates: () => [] })
  modules.set('@hcengineering/text', { EmptyMarkup: '', isEmptyMarkup: (value: string) => value === '' })
  modules.set('@hcengineering/tags', { default: { class: { TagReference: labelClass }, component: {} } })
  for (const id of ['activity', 'contact', 'preference', 'text-editor', 'view']) {
    modules.set(`@hcengineering/${id}`, { default: { class: {}, component: {}, string: {} } })
  }
  modules.set('@hcengineering/task-resources', {
    taskTypeStore: store(new Map()),
    TaskKindSelector: component(
      'TaskKind',
      "<script>export let value; if (value === undefined || value === '') value = 'kind'</script>"
    )
  })
  modules.set('@hcengineering/view-resources', {
    FixedColumn: empty,
    ObjectBox: empty,
    statusStore: store({ byId: new Map() })
  })
  modules.set('@hcengineering/uploader', {
    uploadFiles: async (
      files: File[],
      {
        confirmFileUploaded
      }: {
        confirmFileUploaded: (file: { uuid: string, name: string, file: File }, signal: AbortSignal) => Promise<boolean>
      }
    ) => {
      for (const file of files) {
        await workspace.waitForUpload?.()
        await confirmFileUploaded({ uuid: `blob-${file.name}`, name: file.name, file }, new AbortController().signal)
      }
    }
  })
  modules.set(resolve(plugins, 'attachment-resources/src/utils'), { confirmAttachmentUpload: async () => true })
  modules.set('@hcengineering/text-editor-resources', {
    AttachIcon: empty,
    StyledTextBox: component(
      'TextBox',
      `<script>
        export let content
        export function removeAttachment () {}
        export function setContent (value) { content = value }
      </script>
      <textarea data-description bind:value={content} />`
    )
  })
  modules.set(resolve(plugins, 'attachment-resources/src/components/AttachmentsGrid.svelte'), { default: empty })
  modules.set('./icons/Forward.svelte', { default: empty })
  modules.set('..', { default: { string: { Create: 'Create' } } })

  const presentation = {
    ...runtime.load(resolve(presentationSource, 'drafts.ts')),
    ActionContext: empty,
    createMarkup: async (_id: unknown, markup: string) => `stored-${markup}`,
    createQuery: () => {
      let current: object | undefined
      return {
        query: (_class: Ref<Class<Doc>>, query: Record<string, unknown>, publish: (docs: unknown[]) => void) => {
          // A live query ignores a repeated request.
          const request = { _class, query }
          if (deepEqual(current, request)) return
          current = request
          setTimeout(() => {
            if (current !== request) return
            publish(_class === tracker.class.Project ? [project] : workspace.matching(_class, query))
          }, 0)
        },
        unsubscribe: () => {
          current = undefined
        }
      }
    },
    deleteFile: async (file: string) => {
      workspace.deletedFiles.push(file)
    },
    DocCreateExtComponent: empty,
    DocCreateExtensionManager: { create: () => ({ commit: async () => {}, getAnalyticsProps: async () => ({}) }) },
    getClient: () => new core.TxOperations(client, person),
    getMarkup: async () => '',
    MessageBox: empty,
    SpaceSelector: empty
  }
  modules.set('@hcengineering/presentation', presentation)
  modules.set('@hcengineering/presentation', {
    ...presentation,
    Card: runtime.load(resolve(presentationSource, 'components/Card.svelte')).default
  })
  modules.set('@hcengineering/attachment-resources', {
    AttachmentPresenter: component(
      'Attachment',
      `<script>
        import { createEventDispatcher } from 'svelte'
        export let value
        const dispatch = createEventDispatcher()
      </script>
      <button data-file={value.file} on:click={() => dispatch('remove', value)} />`
    ),
    AttachmentStyledBox: runtime.load(
      resolve(plugins, 'attachment-resources/src/components/AttachmentStyledBox.svelte')
    ).default
  })
  modules.set(resolve(__dirname, '../utils'), { createIssueTypeMixinDefaults: async () => {} })
  modules.set(resolve(__dirname, '../issues'), {
    activeComponent: store(undefined),
    activeMilestone: store(undefined),
    generateIssueShortLink: (identifier: string) => `https://example.com/${identifier}`,
    updateIssueRelation: async () => {}
  })
  let copies = 0
  modules.set(resolve(__dirname, '../message-issue'), {
    getCopyableMessageAttachments: () => [],
    copyMessageAttachments: async (_sources: unknown, files: Attachment[], description: string) => {
      const attachments = files.map((file) => ({ ...file, file: `copy-${++copies}` }))
      if (files.length > 0) await workspace.waitForCopy?.()
      return { attachments, description }
    }
  })
  for (const path of [
    'SetParentIssueActionPopup',
    'components/ComponentSelector',
    'icons/Collapsed',
    'icons/Expanded',
    'issues/AssigneeEditor',
    'issues/IssueNotification',
    'issues/ParentIssue',
    'issues/StatusEditor',
    'issues/timereport/EstimationEditor',
    'milestones/MilestoneSelector',
    'projects/ProjectPresenter',
    'templates/DraftIssueChildEditor',
    'templates/EstimationEditor'
  ]) {
    modules.set(resolve(componentsPath, `${path}.svelte`), { default: empty })
  }
  modules.set(resolve(componentsPath, 'issues/PriorityEditor.svelte'), { default: priority })
  return runtime.load(resolve(componentsPath, 'CreateIssue.svelte')).default as FormConstructor
}

const CreateIssue = loadComponent()

interface Drafts {
  DraftController: {
    new (id: string, parent: string): { save: (draft: object) => void, destroy: () => void }
    save: (id: string, draft: object) => void
    remove: (id: string) => void
  }
  draftsStore: { subscribe: (run: (drafts: Record<string, any>) => void) => () => void }
}
const { DraftController, draftsStore } = runtime.modules.get('@hcengineering/presentation') as Drafts

export function drafts (): Record<string, any> {
  let current: Record<string, any> = {}
  draftsStore.subscribe((value) => {
    current = value
  })()
  return current
}

/** The issue draft that the dialog restores on its next start. */
export function issueDraft (): IssueCreationDraft | undefined {
  const [id] = drafts()[tracker.ids.IssueDraft] ?? []
  return id === undefined ? undefined : drafts()[id]
}

export function saveIssueDraft (draft: Partial<IssueCreationDraft>): void {
  const controller = new DraftController(draft._id ?? 'draft', tracker.ids.IssueDraft)
  controller.save({
    _id: 'draft',
    title: 'Keep this title',
    description: '',
    space: projectId,
    status: 'status',
    priority: IssuePriority.NoPriority,
    assignee: null,
    component: null,
    milestone: null,
    startDate: null,
    dueDate: null,
    estimation: 0,
    labels: [],
    subIssues: [],
    ...draft
  })
  controller.destroy()
}

export function draftLabel (tag: string): TagReference {
  return {
    _class: labelClass,
    _id: `${tag}-draft`,
    space: 'workspace',
    title: tag,
    tag,
    color: 1
  } as unknown as TagReference
}

/** Stage a sub-issue draft with one file, as the sub-issue editor does. */
export function childDraft (id: string): IssueDraft {
  const file = {
    _id: `${id}-file`,
    _class: attachment.class.Attachment,
    attachedTo: id,
    attachedToClass: trackerModel.class.Issue,
    collection: 'attachments',
    space: projectId,
    name: `${id}.txt`,
    file: `blob-${id}`,
    type: 'text/plain',
    size: 1,
    lastModified: 0
  }
  DraftController.save(`${id}_attachments`, { [file._id]: file })
  return {
    _id: id as Ref<Issue>,
    title: `Title of ${id}`,
    description: '',
    kind: 'kind' as Ref<TaskType>,
    space: projectId,
    status: 'child-status' as IssueDraft['status'],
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

export interface CreateIssueForm {
  save: () => Promise<void>
  createAsNew: () => Promise<void>
  /** Whether the dialog offers a separate issue. */
  offersNewIssue: () => boolean
  /** Text and address of the link to the saved issue. */
  savedIssueLink: () => string | undefined
  setTitle: (value: string) => Promise<void>
  title: () => string
  setDescription: (value: string) => Promise<void>
  raiseChildPriority: (id: string) => Promise<void>
  attach: (name: string) => Promise<void>
  removeFile: (file: string) => Promise<void>
  stagedFiles: () => string[]
  /** Undefined while the dialog is open, otherwise the ID passed to the caller. */
  closedWith: () => Ref<Issue> | undefined
  destroy: () => void
}

const mounted = new Set<CreateIssueForm>()

async function settle (): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await runtime.tick()
  }
}

export async function openForm (target: IssueWorkspace, shouldSaveDraft = true): Promise<CreateIssueForm> {
  workspace = target
  const root = document.createElement('div')
  document.body.append(root)
  const dialog = new CreateIssue({
    target: root,
    props: { space: projectId, relatedTo: undefined, parentIssue: undefined, originalIssue: undefined, shouldSaveDraft }
  })
  let closed: { id: Ref<Issue> | undefined } | undefined
  dialog.$on('close', ({ detail }) => {
    closed = { id: detail ?? undefined }
  })
  await settle()

  const query = <T extends HTMLElement> (selector: string): T => {
    const element = root.querySelector<T>(selector)
    if (element === null) throw new Error(`The dialog has no ${selector}`)
    return element
  }
  const input = async (selector: string, value: string): Promise<void> => {
    const element = query<HTMLTextAreaElement>(selector)
    element.value = value
    element.dispatchEvent(new Event('input'))
    await settle()
  }
  const newIssueButton = `[data-label="${tracker.string.CreateAsNewIssue}"]`
  const submit = async (start: () => void): Promise<void> => {
    start()
    await settle()
    for (let i = 0; i < 20 && root.querySelector('[data-loading="true"]') !== null; i++) await settle()
    const alert = root.querySelector('[role="alert"]')
    if (alert !== null) throw new Error(alert.textContent ?? '')
    if (closed === undefined) throw new Error('The dialog neither closed nor reported an error')
  }

  const form: CreateIssueForm = {
    save: async () => {
      await submit(() => {
        query('form').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
      })
    },
    createAsNew: async () => {
      await submit(() => {
        query(newIssueButton).click()
      })
    },
    offersNewIssue: () => root.querySelector(newIssueButton) !== null,
    savedIssueLink: () => {
      const link = root.querySelector('a')
      return link === null ? undefined : `${link.textContent ?? ''} ${link.href}`
    },
    setTitle: async (value) => {
      await input('[data-title]', value)
    },
    title: () => query<HTMLTextAreaElement>('[data-title]').value,
    setDescription: async (value) => {
      await input('[data-description]', value)
    },
    raiseChildPriority: async (id) => {
      query(`.row [data-priority="${id}"]`).click()
      await settle()
    },
    attach: async (name) => {
      const files = query<HTMLInputElement>('input[type="file"]')
      Object.defineProperty(files, 'files', { configurable: true, value: [new File(['x'], name)] })
      files.dispatchEvent(new Event('change'))
      await settle()
    },
    removeFile: async (file) => {
      query(`[data-file="${file}"]`).click()
      await settle()
    },
    stagedFiles: () =>
      Array.from(root.querySelectorAll<HTMLElement>('[data-file]')).map(({ dataset }) => dataset.file ?? ''),
    closedWith: () => closed?.id,
    destroy: () => {
      if (!mounted.delete(form)) return
      dialog.$destroy()
      root.remove()
    }
  }
  mounted.add(form)
  return form
}

/** Close open dialogs and forget their drafts. */
export function resetForms (): void {
  for (const form of mounted) form.destroy()
  for (const id of Object.keys(drafts())) DraftController.remove(id)
}
