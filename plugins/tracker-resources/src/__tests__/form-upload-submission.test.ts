/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import SHA256 from 'crypto-js/sha256'
import { resolve } from 'node:path'
import { TextEncoder } from 'node:util'

globalThis.TextEncoder = TextEncoder

interface MountedForm {
  $destroy: () => void
  $on: (event: string, callback: () => void) => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedForm

const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
    tick: () => Promise<void>
  }
}

const issueForm = resolve(__dirname, '../components/CreateIssue.svelte')
const cardForm = resolve(__dirname, '../../../card-resources/src/components/NewCardForm.svelte')

function mountForm (form: string): {
  close: () => void
  finishUpload: () => Promise<void>
  beginWaiting: jest.Mock
  create: jest.Mock
  attach: jest.Mock
} {
  const { evaluate, load, modules, tick } = componentRuntime()
  const component = (name: string, source: string): unknown => evaluate(source, name + '.svelte').default
  const empty = component('Empty', '<span />')
  const defaultValue = (value: unknown): { default: unknown } => ({ default: value })
  const store = <T> (value: T): { subscribe: (run: (value: T) => void) => () => void } => ({
    subscribe (run) {
      run(value)
      return () => {}
    }
  })
  const file = new File(['contents'], 'pending.txt')
  let pending = true
  let complete: () => void = () => {}
  const upload = new Promise<void>((resolve) => {
    complete = resolve
  })
  const beginWaiting = jest.fn(async () => {
    await upload
  })
  let closed = false
  const create = jest.fn(async () => {
    // Capture an unexpected save before it can call into the destroyed form.
    if (closed) await new Promise<void>(() => {})
  })
  const attach = jest.fn()
  const saveFile = (target: unknown): void => {
    if (!pending) attach(target, file)
  }

  const project = { _id: 'space', identifier: 'TEST', defaultIssueStatus: 'open' }
  const issueClass = 'tracker.class.Issue'
  const operations = {
    notMatch () {
      return this
    },
    addCollection: create,
    getModel: () => ({ findObject: () => undefined }),
    commit: async () => ({ result: true })
  }
  const client = {
    apply: () => operations,
    getHierarchy: () => ({ getAttribute: () => undefined }),
    getModel: () => ({ findAllSync: () => [] }),
    updateDoc: async () => ({ object: { sequence: 1 } })
  }
  const draft = { title: 'Untitled card', description: '' }
  modules.set('uploadFixture', { beginWaiting, saveFile })
  const editor = component(
    'AttachmentBox',
    `
    <script>
      import { beginWaiting, saveFile } from 'uploadFixture'
      export let content
      export let objectId
      export async function finishPendingAttachments() { await beginWaiting() }
      export function createAttachments(target = objectId) { saveFile(target) }
      export function removeDraft() {}
      export function completeAttachments() {}
      export function getAttachments() { return [] }
    </script>
    <slot name="actions" />
  `
  )
  modules.set('@hcengineering/attachment-resources', { AttachmentStyledBox: editor })
  modules.set('@hcengineering/core', {
    default: { space: { Space: 'space' }, string: { Space: 'Space' } },
    AccountRole: { Guest: 'guest' },
    fillDefaults: jest.fn(),
    generateId: () => 'new-item',
    getCurrentAccount: () => ({ uuid: 'account', role: 'guest' })
  })
  modules.set('@hcengineering/text', { EmptyMarkup: '', isEmptyMarkup: (value: string) => value === '' })
  modules.set('crypto-js/sha256', { default: SHA256 })
  modules.set('@hcengineering/platform', {
    translate: async () => 'Created',
    setPlatformStatus: async () => {},
    unknownError: (error: unknown) => error
  })
  modules.set('@hcengineering/presentation', {
    Card: component(
      'Dialog',
      `
      <script>
        export let canSave
        export let okAction
        export let onCancel
      </script>
      <button disabled={!canSave} on:click={okAction}>Submit</button>
      <button on:click={onCancel}>Close</button>
      <slot name="title" />
      <slot />
    `
    ),
    DocCreateExtComponent: empty,
    DocCreateExtensionManager: {
      create: () => ({ commit: jest.fn(), getAnalyticsProps: async () => ({}) })
    },
    DraftController: class {
      get (): undefined {
        return undefined
      }

      private update: ((value: unknown) => void) | undefined

      subscribe (update: (value: unknown) => void): () => void {
        this.update = update
        return () => {
          this.update = undefined
        }
      }

      save (value: unknown): void {
        this.update?.(value)
      }
      remove (): void {}
    },
    MultipleDraftController: class {
      getNext (): undefined {
        return undefined
      }
    },
    SpaceSelector: empty,
    createQuery: () => ({
      query: (classId: string, _filter: unknown, receive: (result: unknown[]) => void) => {
        receive(classId === 'tracker.class.Project' ? [project] : [])
      },
      unsubscribe: jest.fn()
    }),
    draftsStore: store({ draft }),
    getClient: () => client,
    getCommunicationClient: () => ({})
  })
  modules.set('@hcengineering/ui', {
    ButtonIcon: empty,
    EditBox: empty,
    FocusHandler: empty,
    Label: empty,
    ModernEditbox: empty,
    ModernButton: component(
      'PostButton',
      '<script>export let disabled</script><button {disabled} on:click>Submit</button>'
    ),
    addNotification: jest.fn(),
    createFocusManager: jest.fn(),
    showPopup: (_component: unknown, _props: unknown, _anchor: unknown, confirm: (accepted: boolean) => void) => {
      confirm(true)
    },
    themeStore: store({ language: 'en' })
  })
  modules.set('@hcengineering/analytics', { Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } })
  modules.set('@hcengineering/task-resources', {
    TaskKindSelector: component('TaskKindSelector', '<script>export let value = "task"</script>')
  })
  modules.set('@hcengineering/tracker', {
    IssuePriority: { NoPriority: 0 },
    TrackerEvents: { IssueCreated: 'created' }
  })
  modules.set('@hcengineering/chat', defaultValue({ masterTag: { Thread: 'thread' } }))
  modules.set('@hcengineering/communication-resources', { defaultMessageInputActions: [] })
  modules.set('@hcengineering/contact-resources', { permissionsStore: store({}) })
  modules.set('@hcengineering/text-editor', defaultValue({ string: { Attach: 'Attach' } }))
  modules.set('@hcengineering/view-resources', { canCreateObject: () => true })
  for (const id of ['activity', 'attachment', 'preference', 'tags', 'text-editor-resources', 'text-markdown', 'view']) {
    modules.set('@hcengineering/' + id, {})
  }

  const fromForm = (id: string, value: unknown): void => {
    modules.set(resolve(form, '..', id), value)
  }
  fromForm(
    '../plugin',
    defaultValue({
      class: {
        Issue: issueClass,
        Project: 'tracker.class.Project',
        CardSpace: 'card-space'
      },
      ids: { IssueDraft: 'draft', NoParent: 'no-parent' },
      icon: {},
      mixin: { CreateCardExtension: 'create-card-extension' },
      string: {}
    })
  )
  if (form === issueForm) {
    fromForm('../issue-defaults', { fillIssueDefaults: jest.fn() })
    fromForm('../issue-field-requirements', {
      isIssueFieldRequired: () => false,
      validateIssueDraftAssignees: jest.fn()
    })
    fromForm('../issue-title', { normalizeIssueTitle: (value: string) => value.trim() })
    fromForm('../issues', {
      activeComponent: store(null),
      activeMilestone: store(null),
      generateIssueShortLink: jest.fn()
    })
    fromForm('../message-issue', {
      getCopyableMessageAttachments: () => [],
      copyMessageAttachments: async () => ({ attachments: [] })
    })
    fromForm('../utils', { createIssueTypeMixinDefaults: jest.fn() })
    fromForm('./duplicate-issue', { getDuplicateIssueCustomFields: () => ({ mixins: new Map() }) })
    fromForm(
      './SubIssues.svelte',
      defaultValue(
        component(
          'SubIssues',
          `<script>
        export function save() {}
        export function complete() {}
        export function getAttachments() { return [] }
      </script>`
        )
      )
    )
    for (const path of [
      './SetParentIssueActionPopup.svelte',
      './components/ComponentSelector.svelte',
      './issues/AssigneeEditor.svelte',
      './issues/IssueNotification.svelte',
      './issues/ParentIssue.svelte',
      './issues/PriorityEditor.svelte',
      './issues/StatusEditor.svelte',
      './issues/timereport/EstimationEditor.svelte',
      './milestones/MilestoneSelector.svelte',
      './projects/ProjectPresenter.svelte'
    ]) {
      fromForm(path, defaultValue(empty))
    }
  } else {
    fromForm('../draft', { getCardDraftKey: () => 'draft', getEmptyCardDraft: () => ({}) })
    fromForm('../index', { TypeSelector: empty })
    fromForm('../utils', { createCard: create, isBaseTypeWithSubtypes: () => false })
    fromForm('./EditorActions.svelte', defaultValue(empty))
  }

  const Form = load(form).default as ComponentConstructor
  const mounted = new Form({
    target: document.body,
    props:
      form === issueForm
        ? { space: 'space', initialData: { title: 'Pending issue', description: '' } }
        : { space: 'space', type: 'card-type' }
  })
  const close = (): void => {
    if (closed) return
    closed = true
    mounted.$destroy()
  }
  mounted.$on('close', close)

  return {
    close,
    beginWaiting,
    create,
    attach,
    async finishUpload () {
      pending = false
      complete()
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      await tick()
    }
  }
}

describe.each([
  { name: 'CreateIssue', form: issueForm },
  { name: 'NewCardForm', form: cardForm }
])('$name submission with a pending upload', ({ form }) => {
  test.each([true, false])('creates with the uploaded file only if still open (closed: %s)', async (closed) => {
    const { close, finishUpload, beginWaiting, create, attach } = mountForm(form)
    const button = (label: string): HTMLButtonElement => {
      const match = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === label)
      if (match === undefined) throw new Error('Missing button: ' + label)
      return match
    }
    try {
      await Promise.resolve()
      button('Submit').click()
      expect(beginWaiting).toHaveBeenCalledTimes(1)
      expect(create).not.toHaveBeenCalled()
      if (closed) {
        if (form === issueForm) button('Close').click()
        else close()
      }
      await finishUpload()
      if (closed) {
        expect(create).not.toHaveBeenCalled()
        expect(attach).not.toHaveBeenCalled()
      } else {
        expect(create).toHaveBeenCalledTimes(1)
        expect(attach).toHaveBeenCalledTimes(1)
        expect(attach).toHaveBeenCalledWith('new-item', expect.objectContaining({ name: 'pending.txt' }))
      }
    } finally {
      close()
    }
  })
})
