<!--
// Copyright © 2022 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import activity from '@hcengineering/activity'
  import { Analytics } from '@hcengineering/analytics'
  import attachment, { Attachment } from '@hcengineering/attachment'
  import { AttachmentPresenter, AttachmentStyledBox } from '@hcengineering/attachment-resources'
  import { Employee } from '@hcengineering/contact'
  import core, {
    AccountRole,
    type AttachedData,
    Class,
    type CommitResult,
    Doc,
    DocData,
    fillDefaults,
    generateId,
    getCurrentAccount,
    makeCollabId,
    makeDocCollabId,
    type PersonId,
    Ref,
    SortingOrder,
    toIdMap
  } from '@hcengineering/core'
  import platform, {
    getResource,
    PlatformError,
    setPlatformStatus,
    translate,
    unknownError
  } from '@hcengineering/platform'
  import preference, { SpacePreference } from '@hcengineering/preference'
  import {
    Card,
    createMarkup,
    createQuery,
    deleteFile,
    DocCreateExtComponent,
    DocCreateExtensionManager,
    DraftController,
    getClient,
    getMarkup,
    KeyedAttribute,
    MessageBox,
    MultipleDraftController,
    SpaceSelector
  } from '@hcengineering/presentation'
  import tags, { type TagElement, TagReference } from '@hcengineering/tags'
  import { TaskType } from '@hcengineering/task'
  import { TaskKindSelector } from '@hcengineering/task-resources'
  import { EmptyMarkup, isEmptyMarkup } from '@hcengineering/text'
  import {
    Component as ComponentType,
    Issue,
    IssueDraft,
    IssueParentInfo,
    IssuePriority,
    IssueStatus,
    IssueTemplate,
    Milestone,
    Project,
    ProjectTargetPreference,
    TrackerEvents
  } from '@hcengineering/tracker'
  import {
    addNotification,
    Button,
    Component,
    createFocusManager,
    DatePresenter,
    EditBox,
    FocusHandler,
    IconAttachment,
    Label,
    showPopup,
    themeStore
  } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { ObjectBox } from '@hcengineering/view-resources'
  import SHA256 from 'crypto-js/sha256'
  import { createEventDispatcher, onDestroy, tick } from 'svelte'

  import { fillIssueDefaults } from '../issue-defaults'
  import {
    findUnassignedDraftChild,
    hasIssueAssignee,
    isIssueFieldRequired,
    validateIssueDraftAssignees
  } from '../issue-field-requirements'
  import { handleIssueTitleKeyDown, normalizeIssueTitle } from '../issue-title'
  import { activeComponent, activeMilestone, generateIssueShortLink, updateIssueRelation } from '../issues'
  import { copyMessageAttachments, getCopyableMessageAttachments, type MessageIssueData } from '../message-issue'
  import tracker from '../plugin'
  import { createIssueTypeMixinDefaults } from '../utils'
  import SetParentIssueActionPopup from './SetParentIssueActionPopup.svelte'
  import SubIssues from './SubIssues.svelte'
  import ComponentSelector from './components/ComponentSelector.svelte'
  import { getDuplicateIssueCustomFields } from './duplicate-issue'
  import AssigneeEditor from './issues/AssigneeEditor.svelte'
  import IssueNotification from './issues/IssueNotification.svelte'
  import ParentIssue from './issues/ParentIssue.svelte'
  import PriorityEditor from './issues/PriorityEditor.svelte'
  import StatusEditor from './issues/StatusEditor.svelte'
  import EstimationEditor from './issues/timereport/EstimationEditor.svelte'
  import MilestoneSelector from './milestones/MilestoneSelector.svelte'
  import ProjectPresenter from './projects/ProjectPresenter.svelte'
  import type {
    IssueCreationDraft,
    IssueSentContent,
    LegacyIssueSentContent,
    StoredIssueSentContent
  } from '../issue-create-progress'

  export let space: Ref<Project> | undefined
  export let status: Ref<IssueStatus> | undefined = undefined
  export let priority: IssuePriority | undefined = undefined
  export let assignee: Ref<Employee> | null = null
  export let component: Ref<ComponentType> | null = null
  export let milestone: Ref<Milestone> | null = null
  export let relatedTo: Doc | undefined
  export let shouldSaveDraft: boolean = true
  export let parentIssue: Issue | undefined
  export let originalIssue: Issue | undefined
  export let initialData:
    | (Pick<IssueDraft, 'title' | 'description'> & Partial<Pick<MessageIssueData, 'sourceAttachments'>>)
    | undefined = undefined
  const sourceMessageAttachments = initialData?.sourceAttachments ?? []
  let messageAttachments = getCopyableMessageAttachments(sourceMessageAttachments)

  const mDraftController = new MultipleDraftController(tracker.ids.IssueDraft)
  // Stored across the function/dispatch boundary so the success-path close
  // (fired by Card after okAction resolves) can forward the new issue's id
  // to the showPopup callback. Stays undefined on cancel → existing callers
  // see no behavior change.
  let createdIssueId: Ref<Issue> | undefined
  let confirmedIssue: Issue | undefined
  let createAsNewRequested = false
  let copyingAttachments: { current: number, total: number } | undefined
  const id: Ref<Issue> = generateId()
  const draftController = new DraftController<IssueCreationDraft>(
    shouldSaveDraft ? (mDraftController.getNext() ?? id) : undefined,
    tracker.ids.IssueDraft
  )

  let draft = shouldSaveDraft ? draftController.get() : undefined

  onDestroy(
    draftController.subscribe((val) => {
      draft = shouldSaveDraft ? val : undefined
    })
  )
  const me = getCurrentAccount()
  const client = getClient()
  const hierarchy = client.getHierarchy()
  const parentQuery = createQuery()

  let _space = draft?.space ?? space
  // let project: Project | undefined
  let object = getDefaultObjectFromDraft() ?? getDefaultObject(id)
  let isAssigneeTouched = false
  let kind: Ref<TaskType> | undefined = draft == null ? originalIssue?.kind : undefined
  let duplicateSource = draft == null ? originalIssue : undefined

  let templateId: Ref<IssueTemplate> | undefined = draft?.template?.template
  let appliedTemplateId: Ref<IssueTemplate> | undefined = draft?.template?.template

  let template: IssueTemplate | undefined = undefined
  const templateQuery = createQuery()

  kind = draft?.sent?.at(-1)?.kind ?? kind

  function objectChange(object: IssueDraft, empty: Partial<IssueDraft>): void {
    if (shouldSaveDraft && createdIssueId === undefined) {
      draftController.save(object, empty)
    }
  }

  $: if (object.parentIssue !== undefined) {
    parentQuery.query(
      tracker.class.Issue,
      {
        _id: object.parentIssue
      },
      (res) => {
        ;[parentIssue] = res
      }
    )
  } else {
    parentQuery.unsubscribe()
    parentIssue = undefined
  }

  function getDefaultObjectFromDraft(): IssueCreationDraft | undefined {
    if (draft == null) {
      return
    }

    const _parentIssue = parentIssue
    return {
      ...draft,
      ...(status != null ? { status } : {}),
      ...(priority != null ? { priority } : {}),
      ...(assignee != null ? { assignee } : {}),
      ...(component != null ? { component } : {}),
      ...(milestone != null ? { milestone } : {}),
      ...(_parentIssue !== undefined ? { parentIssue: _parentIssue._id } : {})
    }
  }

  function getDefaultObject(id: Ref<Issue> | undefined = undefined, ignoreOriginal = false): IssueCreationDraft {
    const base: IssueDraft = {
      _id: id ?? generateId(),
      title: initialData?.title ?? '',
      description: initialData?.description ?? EmptyMarkup,
      kind: '' as Ref<TaskType>,
      priority: priority ?? IssuePriority.NoPriority,
      space: _space as Ref<Project>,
      component: component ?? $activeComponent ?? null,
      startDate: null,
      dueDate: null,
      attachments: 0,
      estimation: 0,
      milestone: milestone ?? $activeMilestone ?? null,
      status,
      assignee,
      labels: [],
      parentIssue: parentIssue?._id,
      subIssues: []
    }
    if (originalIssue !== undefined && !ignoreOriginal) {
      const res: IssueDraft = {
        ...base,
        status: originalIssue.status,
        priority: originalIssue.priority,
        component: originalIssue.component,
        milestone: originalIssue.milestone ?? null,
        startDate: originalIssue.startDate ?? null,
        dueDate: originalIssue.dueDate,
        assignee: originalIssue.assignee,
        estimation: originalIssue.estimation,
        parentIssue: originalIssue.parents[0]?.parentId,
        title: `${originalIssue.title} (copy)`
      }
      void getMarkup(makeDocCollabId(originalIssue, 'description'), originalIssue.description).then((res) => {
        object.description = res
      })
      void client.findAll(tags.class.TagReference, { attachedTo: originalIssue._id }).then((p) => {
        object.labels = p
      })
      if (originalIssue.relations?.[0] !== undefined) {
        void client.findOne(tracker.class.Issue, { _id: originalIssue.relations[0]._id as Ref<Issue> }).then((p) => {
          relatedTo = p
        })
      }

      return res
    }
    return base
  }
  fillDefaults(hierarchy, object, tracker.class.Issue)

  let currentProject: Project | undefined

  let closed = false
  onDestroy(() => {
    closed = true
  })

  let descriptionBox: AttachmentStyledBox | undefined

  $: updateIssueStatusId(object, currentProject)
  $: updateAssigneeId(object, currentProject)
  $: assigneeRequired = isIssueFieldRequired(currentProject, 'assignee')
  $: missingChildAssignee = assigneeRequired && findUnassignedDraftChild(object.subIssues) !== undefined
  $: canSave =
    descriptionBox != null &&
    normalizeIssueTitle(object.title ?? '').length > 0 &&
    object.status !== undefined &&
    kind !== undefined &&
    currentProject !== undefined &&
    !missingChildAssignee &&
    (!assigneeRequired || hasIssueAssignee(object.assignee))

  $: empty = {
    assignee: assignee ?? currentProject?.defaultAssignee,
    status: status ?? currentProject?.defaultIssueStatus,
    parentIssue: parentIssue?._id,
    description: EmptyMarkup,
    component: component ?? $activeComponent ?? null,
    milestone: milestone ?? $activeMilestone ?? null,
    priority: priority ?? IssuePriority.NoPriority,
    space: _space
  }

  $: objectChange(object, empty)

  // Milestone and component belong to the original project. They are cleared when the duplicate moves to another
  // project and restored when the user switches back, unless a different value was picked in between.
  let milestoneClearedBySwitch = false
  let componentClearedBySwitch = false

  $: if (duplicateSource !== undefined && _space !== undefined) {
    if (_space !== duplicateSource.space) {
      if (object.milestone != null && object.milestone === duplicateSource.milestone) {
        object.milestone = null
        milestoneClearedBySwitch = true
      }
      if (object.component != null && object.component === duplicateSource.component) {
        object.component = null
        componentClearedBySwitch = true
      }
    } else {
      if (milestoneClearedBySwitch && object.milestone == null) object.milestone = duplicateSource.milestone ?? null
      if (componentClearedBySwitch && object.component == null) object.component = duplicateSource.component ?? null
      milestoneClearedBySwitch = false
      componentClearedBySwitch = false
    }
  }

  $: if (_space !== undefined && object.space !== _space) {
    object.space = _space
  }

  function resetObject(preserveAttempt = false): void {
    templateId = undefined
    template = undefined
    duplicateSource = undefined
    const { _id, sent } = object
    object =
      preserveAttempt && sent !== undefined
        ? { ...getDefaultObject(_id, true), sent }
        : getDefaultObject(undefined, true)
    if (!preserveAttempt) confirmedIssue = undefined
    fillDefaults(hierarchy, object, tracker.class.Issue)
  }

  $: if (templateId !== undefined) {
    templateQuery.query(tracker.class.IssueTemplate, { _id: templateId }, (res) => {
      template = res[0]
    })
  } else {
    template = undefined
    templateQuery.unsubscribe()
  }

  function tagAsRef(tag: TagElement): TagReference {
    return {
      _class: tags.class.TagReference,
      _id: generateId(),
      attachedTo: '' as Ref<Doc>,
      attachedToClass: tracker.class.Issue,
      collection: 'labels',
      space: core.space.Workspace,
      modifiedOn: 0,
      modifiedBy: '' as PersonId,
      title: tag.title,
      tag: tag._id,
      color: tag.color
    }
  }

  async function updateTemplate(template: IssueTemplate): Promise<void> {
    if (object.template?.template === template._id) {
      return
    }
    const { _class, _id, space, children, comments, attachments, labels, description, ...templBase } = template

    const allLabels = new Set<Ref<TagElement>>()
    for (const label of labels ?? []) {
      allLabels.add(label)
    }
    for (const child of children) {
      for (const label of child.labels ?? []) {
        allLabels.add(label)
      }
    }
    const tagElements = toIdMap(await client.findAll(tags.class.TagElement, { _id: { $in: Array.from(allLabels) } }))

    object.subIssues = template.children.map((p) => {
      return {
        ...p,
        kind: p.kind ?? kind ?? ('' as Ref<TaskType>),
        _id: generateId(),
        space: _space as Ref<Project>,
        subIssues: [],
        startDate: null,
        dueDate: null,
        labels:
          p.labels !== undefined
            ? p.labels
                .map((p) => {
                  const val = tagElements.get(p)
                  return val !== undefined ? tagAsRef(val) : undefined
                })
                .filter((p) => p !== undefined)
            : [],
        status: currentProject?.defaultIssueStatus
      }
    })

    object = {
      ...object,
      description: description ?? EmptyMarkup,
      ...templBase,
      template: {
        template: template._id
      }
    }
    appliedTemplateId = templateId
    object.labels =
      labels !== undefined
        ? labels
            .map((p) => {
              const val = tagElements.get(p)
              return val !== undefined ? tagAsRef(val) : undefined
            })
            .filter((p) => p !== undefined)
        : []

    if (object.kind !== undefined) {
      kind = object.kind
    }
    fillDefaults(hierarchy, object, tracker.class.Issue)
  }

  $: if (template !== undefined) {
    void updateTemplate(template)
  }

  const dispatch = createEventDispatcher()
  const spaceQuery = createQuery()

  const key: KeyedAttribute = {
    key: 'labels',
    attr: client.getHierarchy().getAttribute(tracker.class.Issue, 'labels')
  }

  $: if (_space !== undefined) {
    spaceQuery.query(tracker.class.Project, { _id: _space, members: getCurrentAccount().uuid }, (res) => {
      resetDefaultAssigneeId()
      currentProject = res[0]
    })
  } else {
    currentProject = undefined
  }

  const docCreateManager = DocCreateExtensionManager.create(tracker.class.Issue)

  function updateIssueStatusId(object: IssueDraft, currentProject: Project | undefined): void {
    if (currentProject?.defaultIssueStatus !== undefined && object.status === undefined) {
      object.status = currentProject.defaultIssueStatus
    }
  }

  function resetDefaultAssigneeId(): void {
    if (!isAssigneeTouched && !(object.assignee == null) && object.assignee === currentProject?.defaultAssignee) {
      object = { ...object, assignee: assignee ?? null }
    }
  }

  function updateAssigneeId(draft: IssueDraft, currentProject: Project | undefined): void {
    if (!isAssigneeTouched && draft.assignee == null && currentProject?.defaultAssignee != null) {
      object = { ...object, assignee: currentProject.defaultAssignee }
    }
  }
  function clearParentIssue(): void {
    object.parentIssue = undefined
    parentQuery.unsubscribe()
    parentIssue = undefined
  }

  let subIssuesComponent: SubIssues

  export function canClose(): boolean {
    return true
  }

  export function onOutsideClick(): void {
    objectChange(object, empty)
  }

  const projectPreferences = createQuery()
  let preferences: ProjectTargetPreference[] = []
  $: projectPreferences.query(tracker.class.ProjectTargetPreference, {}, (res) => {
    preferences = res
  })

  async function updateCurrentProjectPref(currentProject: Ref<Project>): Promise<void> {
    if (me?.role === AccountRole.ReadOnlyGuest || me?.role === AccountRole.Guest) return
    const spacePreferences = await client.findOne(tracker.class.ProjectTargetPreference, { attachedTo: currentProject })
    if (spacePreferences === undefined) {
      await client.createDoc(tracker.class.ProjectTargetPreference, currentProject, {
        attachedTo: currentProject,
        props: [],
        usedOn: Date.now()
      })
    } else {
      if (spacePreferences.usedOn + 60 * 1000 < Date.now()) {
        await client.update(spacePreferences, {
          usedOn: Date.now()
        })
      }
    }
  }

  $: if (_space !== undefined) {
    void updateCurrentProjectPref(_space)
  }

  /** Find the issue of an earlier submission. `sent` is set only if everything in that submission is stored. */
  async function findCreatedIssue(
    id: Ref<Issue>,
    attempts: readonly IssueSentContent[]
  ): Promise<{ issue: Issue, sent?: IssueSentContent } | undefined> {
    const issue = await client.findOne(tracker.class.Issue, { _id: id })
    if (issue === undefined) return undefined
    if (issue.createdBy !== me.primarySocialId) {
      throw new Error(await translate(tracker.string.IssueCreationUnconfirmed, {}, $themeStore.language))
    }

    const sent = attempts.find(
      (attempt) =>
        issue.space === attempt.project &&
        issue.title === attempt.title &&
        issue.identifier === attempt.identifier &&
        issue.description === attempt.description
    )
    if (sent === undefined) return { issue }

    if (sent.subIssueIds.length > 0) {
      const saved = await client.findAll(tracker.class.Issue, { attachedTo: id })
      const ids = new Set(saved.map((child) => child._id))
      if (sent.subIssueIds.some((child) => !ids.has(child))) return { issue }
    }
    if (sent.attachmentIds.length > 0 || sent.copiedAttachments.length > 0) {
      const saved = await client.findAll(attachment.class.Attachment, {
        attachedTo: { $in: [id, ...sent.subIssueIds] }
      })
      const ids = new Set(saved.map((file) => file._id))
      const blobs = new Set(saved.map((file) => file.file))
      if (
        sent.attachmentIds.some((file) => !ids.has(file)) ||
        sent.copiedAttachments.some((file) => !blobs.has(file.file))
      ) {
        return { issue }
      }
    }
    return { issue, sent }
  }

  function formValues(): string {
    const ignored = new Set(['_id', 'sent', 'removedStagedAttachments', 'attachments', 'subIssues'])
    const values = Object.entries(object).filter(([key, value]) => value !== undefined && !ignored.has(key))
    values.sort(([left], [right]) => (left > right ? 1 : -1))
    return JSON.stringify(object.subIssues.length > 0 ? [kind, values, object.subIssues] : [kind, values])
  }

  function stagedAttachments(): Attachment[] {
    return [
      ...(descriptionBox?.getAttachments() ?? []),
      ...(subIssuesComponent?.getAttachments(object.subIssues) ?? [])
    ]
  }

  function sameIds(left: readonly string[], right: readonly string[]): boolean {
    const ids = new Set(right)
    return left.length === ids.size && left.every((id) => ids.has(id))
  }

  function compactAttempt(attempt: StoredIssueSentContent | LegacyIssueSentContent): IssueSentContent {
    if (attempt.version === 1) return { ...attempt, subIssueIds: attempt.subIssueIds ?? [] }
    return {
      version: 1,
      id: attempt.id,
      project: attempt.project,
      title: attempt.title,
      identifier: attempt.identifier,
      description: attempt.description,
      kind: attempt.kind,
      fingerprint: SHA256(attempt.values).toString(),
      subIssueIds: [],
      attachmentIds: attempt.attachments.map((file) => file._id),
      sourceAttachments: attempt.sourceAttachments,
      copiedAttachments: attempt.copiedAttachments
    }
  }

  function matchesAttempt(
    sent: IssueSentContent,
    digest: string,
    sourceAttachments: Array<Attachment['file']>,
    stagedFiles: Attachment[]
  ): boolean {
    return (
      sent.project === _space &&
      sent.fingerprint === digest &&
      sameIds(sent.sourceAttachments, sourceAttachments) &&
      sameIds(
        sent.attachmentIds,
        stagedFiles.map((file) => file._id)
      )
    )
  }

  async function hasDraftLabels(id: Ref<Issue>): Promise<boolean> {
    const expected = [{ _id: id, labels: object.labels }, ...object.subIssues].flatMap(({ _id, labels }) =>
      (labels ?? []).map(({ tag }) => ({ attachedTo: _id, tag }))
    )
    if (expected.length === 0) return true
    const saved = await client.findAll(tags.class.TagReference, {
      attachedTo: { $in: expected.map(({ attachedTo }) => attachedTo) }
    })
    return expected.every((label) => saved.some((it) => it.attachedTo === label.attachedTo && it.tag === label.tag))
  }

  async function requireMatchingDraft({ issue, sent }: { issue: Issue, sent?: IssueSentContent }): Promise<Issue> {
    // Compare the draft last, it can change while the labels are read.
    const labelsSaved = sent !== undefined && (await hasDraftLabels(issue._id))
    if (
      sent === undefined ||
      !labelsSaved ||
      !matchesAttempt(
        sent,
        SHA256(formValues()).toString(),
        messageAttachments.map((file) => file.file),
        stagedAttachments()
      )
    ) {
      confirmedIssue = issue
      throw new Error(await translate(tracker.string.IssueSavedDraftChanged, {}, $themeStore.language))
    }
    return issue
  }

  function keepDraft(): void {
    if (shouldSaveDraft) draftController.save(object)
  }

  async function forkConfirmedIssue(): Promise<void> {
    const attempts = (object.sent ?? []).map(compactAttempt)
    const previous = attempts.at(-1)
    const saved = previous === undefined ? undefined : await findCreatedIssue(previous.id, attempts)
    if (saved === undefined) {
      confirmedIssue = undefined
      throw new Error(await translate(tracker.string.IssueCreationUnconfirmed, {}, $themeStore.language))
    }
    const box = descriptionBox
    const values = formValues()
    const staged = stagedAttachments().map((file) => file._id)
    const copies: Attachment[] = []
    const copyFiles = async (
      files: Attachment[],
      description: string
    ): Promise<{ files: Attachment[], description: string }> => {
      const copied = await copyMessageAttachments(
        files.map((attachment) => ({ attachment })),
        files,
        description,
        undefined,
        true
      ).catch(async () => {
        const names = files.map(({ name }) => name).join(', ')
        throw new Error(await translate(tracker.string.MessageAttachmentsNotCopied, { names }, $themeStore.language))
      })
      const result = files.map(
        (file, index): Attachment => ({ ...file, ...copied.attachments[index], _id: generateId<Attachment>() })
      )
      copies.push(...result)
      return { files: result, description: copied.description }
    }
    let parent: Awaited<ReturnType<typeof copyFiles>>
    const children: Array<{ child: IssueDraft, files: Attachment[] }> = []
    try {
      parent = await copyFiles(box?.getAttachments() ?? [], object.description)
      for (const child of object.subIssues) {
        const { files, description } = await copyFiles(subIssuesComponent.getAttachments([child]), child.description)
        children.push({ child: { ...child, _id: generateId<Issue>(), description }, files })
      }
      if (
        !canSave ||
        box !== descriptionBox ||
        values !== formValues() ||
        !sameIds(
          staged,
          stagedAttachments().map((file) => file._id)
        )
      ) {
        throw new Error(await translate(tracker.string.IssueSavedDraftChanged, {}, $themeStore.language))
      }
    } catch (err: unknown) {
      await Promise.allSettled(copies.map((file) => deleteFile(file.file)))
      throw err
    }
    box?.replaceDraftAttachments(parent.files)
    // The saved sub-issues own the previous IDs and files.
    for (const { _id } of object.subIssues) DraftController.remove(`${_id}_attachments`)
    for (const { child, files } of children) {
      if (files.length > 0) {
        DraftController.save(`${child._id}_attachments`, Object.fromEntries(files.map((file) => [file._id, file])))
      }
    }
    object = { ...object, description: parent.description, sent: undefined }
    box?.setContent(parent.description)
    subIssuesComponent.load(children.map(({ child }) => child))
    confirmedIssue = undefined
    keepDraft()
  }

  async function finishCreatedIssue(
    _id: Ref<Issue>,
    value: DocData<Issue>,
    project: Project,
    result?: CommitResult
  ): Promise<void> {
    addNotification(
      await translate(tracker.string.IssueCreated, {}, $themeStore.language),
      value.title,
      IssueNotification,
      {
        issueId: _id,
        subTitlePostfix: (await translate(tracker.string.CreatedOne, {}, $themeStore.language)).toLowerCase(),
        issueUrl: generateIssueShortLink(value.identifier)
      }
    )

    const d1 = Date.now()
    const analyticsProps = await docCreateManager.getAnalyticsProps(project, value)
    Analytics.handleEvent(TrackerEvents.IssueCreated, {
      ok: true,
      id: value.identifier,
      project: project.identifier,
      ...analyticsProps
    })
    if (result !== undefined) console.log('createIssue measure', result, Date.now() - d1)
    // Surface the new issue's id so popup callers can wire follow-up
    // edits (e.g. "Create new parent" needs to set the calling issue's
    // attachedTo to this newly-created issue's _id). The Card's
    // okAction-success path will dispatch 'close' shortly; our on:close
    // handler reads this variable as the close payload.
    descriptionBox?.completeAttachments()
    subIssuesComponent.complete(object.subIssues)
    draftController.remove()
    isAssigneeTouched = false
    createdIssueId = _id
  }

  function requestNewIssue(submit: () => void): void {
    createAsNewRequested = true
    try {
      submit()
    } finally {
      createAsNewRequested = false
    }
  }

  async function submitIssue(): Promise<void> {
    if (createAsNewRequested && confirmedIssue !== undefined) await forkConfirmedIssue()
    await createIssue()
  }

  async function createIssue(): Promise<void> {
    let copiedAttachments: AttachedData<Attachment>[] = []
    let submitted = false
    if (
      !canSave ||
      object.status === undefined ||
      _space === undefined ||
      kind === undefined ||
      currentProject === undefined
    ) {
      throw new Error(await translate(tracker.string.IssueCreationUnconfirmed, {}, $themeStore.language))
    }

    // TODO: We need a measure client and mark all operations with it as measure under one root,
    // to prevent other operations to infer our measurement.
    try {
      await descriptionBox?.finishPendingAttachments()
      await tick()
      if (closed) return

      const attempts = (object.sent ?? []).map(compactAttempt)
      const previous = attempts.at(-1)
      const _id: Ref<Issue> = previous?.id ?? generateId()
      if (previous !== undefined) {
        const saved = await findCreatedIssue(_id, attempts)
        if (saved !== undefined) {
          const confirmed = await requireMatchingDraft(saved)
          await finishCreatedIssue(_id, confirmed, currentProject)
          return
        }
      }

      const values = formValues()
      const digest = SHA256(values).toString()
      const selectedAttachments = messageAttachments
      const sourceAttachments = selectedAttachments.map((file) => file.file)
      const targetAssignee = object.assignee
      validateIssueDraftAssignees(currentProject, object)
      const stagedFiles = stagedAttachments()
      const reuseCopies = previous !== undefined && matchesAttempt(previous, digest, sourceAttachments, stagedFiles)
      if (!reuseCopies && attempts.length >= 5) {
        throw new Error(await translate(tracker.string.IssuePendingAttemptLimit, {}, $themeStore.language))
      }
      const copied = reuseCopies
        ? { attachments: previous.copiedAttachments, description: object.description }
        : await copyMessageAttachments(
            sourceMessageAttachments,
            selectedAttachments,
            object.description,
            (current, total) => {
              copyingAttachments = { current, total }
            }
          ).finally(() => {
            copyingAttachments = undefined
          })
      if (!reuseCopies) copiedAttachments = copied.attachments
      const operations = client.apply(_id, 'tracker.createIssue').notMatch(tracker.class.Issue, { _id })

      const incResult = reuseCopies
        ? undefined
        : await client.updateDoc(tracker.class.Project, core.space.Space, _space, { $inc: { sequence: 1 } }, true)

      const number = reuseCopies
        ? Number(previous.identifier.split('-').at(-1))
        : (incResult as { object: Project }).object.sequence

      const identifier = reuseCopies ? previous.identifier : `${currentProject?.identifier}-${number}`
      const customFields = getDuplicateIssueCustomFields(hierarchy, duplicateSource, kind)

      const value: DocData<Issue> = {
        ...customFields.attributes,
        title: normalizeIssueTitle(object.title),
        description: null,
        assignee: targetAssignee,
        component: object.component,
        milestone: object.milestone,
        number,
        status: object.status,
        priority: object.priority,
        rank: '',
        comments: 0,
        subIssues: 0,
        startDate: object.startDate,
        dueDate: object.dueDate,
        parents:
          parentIssue != null
            ? [
                {
                  parentId: parentIssue._id,
                  parentTitle: parentIssue.title,
                  space: parentIssue.space,
                  identifier: parentIssue.identifier
                },
                ...parentIssue.parents
              ]
            : [],
        reportedTime: 0,
        remainingTime: 0,
        estimation: object.estimation,
        reports: 0,
        relations: relatedTo !== undefined ? [{ _id: relatedTo._id, _class: relatedTo._class }] : [],
        childInfo: [],
        kind,
        identifier
      }
      fillIssueDefaults(hierarchy, object, value)

      if (reuseCopies) {
        value.description = previous.description
      } else if (!isEmptyMarkup(object.description)) {
        const collabId = makeCollabId(tracker.class.Issue, _id, 'description')
        value.description = await createMarkup(collabId, copied.description)
      }

      await docCreateManager.commit(operations, _id, currentProject, value, 'pre')
      fillDefaults(hierarchy, value, tracker.class.Issue)

      await operations.addCollection(
        tracker.class.Issue,
        _space,
        parentIssue?._id ?? tracker.ids.NoParent,
        parentIssue?._class ?? tracker.class.Issue,
        'subIssues',
        value,
        _id
      )
      const taskTypeMixin = operations.getModel().findObject(kind)?.targetClass
      await createIssueTypeMixinDefaults(
        operations,
        _id,
        _space,
        kind,
        taskTypeMixin === undefined ? undefined : customFields.mixins.get(taskTypeMixin)
      )
      for (const [mixin, attributes] of customFields.mixins) {
        if (mixin !== taskTypeMixin) await operations.createMixin(_id, tracker.class.Issue, _space, mixin, attributes)
      }
      await docCreateManager.commit(operations, _id, currentProject, value, 'post')
      for (const label of object.labels) {
        await operations.addCollection(label._class, label.space, _id, tracker.class.Issue, 'labels', {
          title: label.title,
          color: label.color,
          tag: label.tag
        })
      }

      if (relatedTo !== undefined && previous === undefined) {
        const doc = await client.findOne(tracker.class.Issue, { _id })
        if (doc !== undefined) {
          if (client.getHierarchy().isDerived(relatedTo._class, tracker.class.Issue)) {
            await updateIssueRelation(operations, relatedTo as Issue, doc, 'relations', '$push')
          } else {
            const update = await getResource(activity.backreference.Update)
            await update(doc, 'relations', [relatedTo], tracker.string.AddedReference)
          }
        }
      }

      for (const file of copied.attachments) {
        await operations.addCollection(
          attachment.class.Attachment,
          _space,
          _id,
          tracker.class.Issue,
          'attachments',
          file
        )
      }
      const parents: IssueParentInfo[] = [
        {
          parentId: _id,
          parentTitle: value.title,
          space: value.parents[0]?.space ?? currentProject._id,
          identifier: value.identifier
        },
        ...value.parents
      ]
      await subIssuesComponent.save(operations, currentProject, object.subIssues, parents, _id)
      const sent: IssueSentContent = {
        id: _id,
        project: currentProject._id,
        title: value.title,
        identifier: value.identifier,
        description: value.description,
        kind,
        version: 1,
        fingerprint: digest,
        subIssueIds: object.subIssues.map((child) => child._id),
        attachmentIds: stagedFiles.map((file) => file._id),
        sourceAttachments,
        copiedAttachments: copied.attachments
      }
      // A late response can leave several sent attempts unresolved. Keep their expectations until one is confirmed.
      if (!reuseCopies) {
        const history = [...attempts, sent]
        if (new TextEncoder().encode(JSON.stringify(history)).byteLength > 32 * 1024) {
          throw new Error(await translate(tracker.string.IssuePendingAttemptLimit, {}, $themeStore.language))
        }
      }
      await descriptionBox?.createAttachments(_id, operations)
      if (
        values !== formValues() ||
        !sameIds(
          sourceAttachments,
          messageAttachments.map((file) => file.file)
        ) ||
        !sameIds(
          sent.attachmentIds,
          stagedAttachments().map((file) => file._id)
        )
      ) {
        throw new Error(await translate(tracker.string.IssueCreationUnconfirmed, {}, $themeStore.language))
      }
      object.sent = reuseCopies ? attempts : [...attempts, sent]
      keepDraft()
      let saved: Issue | undefined
      let result: CommitResult | undefined
      let denied: Error | undefined
      submitted = true
      try {
        result = await operations.commit()
      } catch (err: unknown) {
        if (
          previous === undefined ||
          !(err instanceof PlatformError) ||
          err.status.code !== platform.status.Forbidden
        ) {
          throw err
        }
        denied = err
      }
      const draftChanged = !matchesAttempt(
        sent,
        SHA256(formValues()).toString(),
        messageAttachments.map((file) => file.file),
        stagedAttachments()
      )
      if (result?.result !== true || draftChanged) {
        const found =
          result?.result === true
            ? await findCreatedIssue(_id, [sent])
            : previous === undefined
              ? undefined
              : await findCreatedIssue(_id, attempts)
        if (found === undefined) {
          throw denied ?? new Error(await translate(tracker.string.IssueCreationUnconfirmed, {}, $themeStore.language))
        }
        saved = await requireMatchingDraft(found)
      }
      await finishCreatedIssue(_id, saved ?? value, currentProject, result)
    } catch (err: any) {
      if (!submitted) {
        await Promise.allSettled(copiedAttachments.map((attachment) => deleteFile(attachment.file)))
      }
      console.error(err)
      Analytics.handleEvent(TrackerEvents.IssueCreated, { ok: false, project: currentProject.identifier })
      Analytics.handleError(err)
      await setPlatformStatus(unknownError(err))
      // Keep the form and any draft untouched and let the dialog stay open with the user's input.
      throw err
    }
  }

  async function setParentIssue(): Promise<void> {
    showPopup(
      SetParentIssueActionPopup,
      { value: { ...object, space: _space, attachedTo: parentIssue?._id } },
      'top',
      (selectedIssue) => {
        if (selectedIssue !== undefined) {
          parentIssue = selectedIssue
          object.parentIssue = parentIssue?._id
        }
      }
    )
  }

  const handleComponentIdChanged = (componentId: Ref<ComponentType> | null | undefined): void => {
    if (componentId === undefined) {
      return
    }

    object.component = componentId
  }

  const handleMilestoneIdChanged = (milestoneId: Ref<Milestone> | null | undefined): void => {
    if (milestoneId === undefined) {
      return
    }

    object.milestone = milestoneId
  }

  function addTagRef(tag: TagElement): void {
    object.labels = [...object.labels, tagAsRef(tag)]
  }
  function handleTemplateChange(evt: CustomEvent<Ref<IssueTemplate>>): void {
    if (templateId == null) {
      templateId = evt.detail
      return
    }
    // Template is already specified, ask to replace.
    showPopup(
      MessageBox,
      {
        label: tracker.string.TemplateReplace,
        message: tracker.string.TemplateReplaceConfirm,
        okLabel: tracker.string.Apply
      },
      'top',
      (result?: boolean) => {
        if (result === true) {
          templateId = evt.detail ?? undefined

          if (templateId === undefined) {
            object.subIssues = []
            resetObject(true)
          }
        }
      }
    )
  }

  async function showConfirmationDialog(): Promise<void> {
    draftController.save(object, empty)
    const isFormEmpty = draft === undefined

    if (isFormEmpty) {
      dispatch('close')
    } else {
      showPopup(
        MessageBox,
        {
          label: tracker.string.NewIssueDialogClose,
          message: tracker.string.NewIssueDialogCloseNote
        },
        'top',
        (result?: boolean) => {
          if (result === true) {
            dispatch('close')
            resetObject()
            draftController.remove()
            descriptionBox?.removeDraft(true)
          }
        }
      )
    }
  }

  $: objectId = object._id
  const manager = createFocusManager()

  let attachments: Map<Ref<Attachment>, Attachment> = new Map<Ref<Attachment>, Attachment>()

  function isMemberOfProject(project: Project | undefined): boolean {
    if (project == null) return false
    const members = project.members
    if (!Array.isArray(members)) return true
    return members.includes(me.uuid)
  }

  async function findDefaultSpace(): Promise<Project | undefined> {
    let targetRef: Ref<Project> | undefined
    if (relatedTo !== undefined) {
      const targets = await client.findAll(tracker.class.RelatedIssueTarget, {})
      // Find a space target first
      targetRef =
        targets.find((t) => t.rule.kind === 'spaceRule' && t.rule.space === relatedTo?.space && t.target !== undefined)
          ?.target ?? undefined
      // Find a class target as second
      targetRef =
        targetRef ??
        targets.find(
          (t) =>
            t.rule.kind === 'classRule' &&
            client.getHierarchy().isDerived(relatedTo?._class as Ref<Class<Doc>>, t.rule.ofClass)
        )?.target ??
        undefined
    }

    if (targetRef === undefined) {
      // Use last created issue in first.
      const projects = await client.findAll(
        tracker.class.ProjectTargetPreference,
        {},
        { sort: { usedOn: SortingOrder.Descending } }
      )
      if (projects.length > 0) {
        targetRef = projects[0]?.attachedTo
      }
    }

    // Find first starred project
    if (targetRef === undefined) {
      const prefs = await client.findAll<SpacePreference>(
        preference.class.SpacePreference,
        {},
        { sort: { modifiedOn: SortingOrder.Ascending } }
      )
      const projects = await client.findAll<Project>(tracker.class.Project, {
        _id: {
          $in: Array.from(prefs.map((it) => it.attachedTo as Ref<Project>).filter((it) => it != null))
        }
      })
      if (projects.length > 0) {
        const candidate = projects[0]
        return isMemberOfProject(candidate) ? candidate : undefined
      }
    }

    if (targetRef !== undefined) {
      const candidate = await client.findOne(tracker.class.Project, { _id: targetRef })
      return isMemberOfProject(candidate) ? candidate : undefined
    }
  }

  $: extraProps = {
    status: object.status,
    priority: object.priority,
    assignee: object.assignee,
    component: object.component,
    milestone: object.milestone,
    relatedTo,
    parentIssue,
    originalIssue,
    preferences
  }
</script>

<FocusHandler {manager} />

<Card
  label={tracker.string.NewIssue}
  okAction={submitIssue}
  {canSave}
  okLabel={tracker.string.SaveIssue}
  on:close={() => dispatch('close', createdIssueId)}
  onCancel={showConfirmationDialog}
  hideAttachments={attachments.size === 0 && messageAttachments.length === 0}
  hideSubheader={parentIssue == null}
  headerNoPadding
  noFade={true}
  on:changeContent
>
  <svelte:fragment slot="header">
    <SpaceSelector
      _class={tracker.class.Project}
      query={{
        archived: false,
        members: getCurrentAccount().uuid
      }}
      label={tracker.string.Project}
      bind:space={_space}
      on:object={(evt) => {
        currentProject = evt.detail ?? undefined
      }}
      kind={'regular'}
      size={'small'}
      component={ProjectPresenter}
      defaultIcon={tracker.icon.Home}
      clearInvalidValue={true}
      {findDefaultSpace}
    />
    <ObjectBox
      _class={tracker.class.IssueTemplate}
      value={templateId}
      docQuery={{
        space: _space
      }}
      on:change={handleTemplateChange}
      kind={'regular'}
      size={'small'}
      label={tracker.string.NoIssueTemplate}
      icon={tracker.icon.IssueTemplates}
      searchField={'title'}
      allowDeselect={true}
      showNavigate={false}
      docProps={{ disabled: true, noUnderline: true }}
      focusIndex={20000}
    />
    <DocCreateExtComponent manager={docCreateManager} kind={'header'} space={currentProject} props={extraProps} />
  </svelte:fragment>
  <svelte:fragment slot="title" let:label>
    <div class="flex-row-center gap-2 pt-1 pb-1 pr-1">
      <span class="overflow-label">
        <Label {label} />
      </span>
      <TaskKindSelector
        projectType={currentProject?.type}
        bind:value={kind}
        baseClass={tracker.class.Issue}
        size={'small'}
      />
      {#if relatedTo}
        <div class="lower mr-2">
          <Label label={tracker.string.RelatedTo} />
        </div>
        <Component
          is={view.component.ObjectPresenter}
          props={{
            value: relatedTo,
            _class: relatedTo._class,
            objectId: relatedTo._id,
            inline: true,
            shouldShowAvatar: false,
            noUnderline: true
          }}
        />
      {/if}
      <DocCreateExtComponent manager={docCreateManager} kind={'title'} space={currentProject} props={extraProps} />
    </div>
  </svelte:fragment>
  <svelte:fragment slot="subheader">
    {#if parentIssue}
      <ParentIssue issue={parentIssue} on:close={clearParentIssue} />
    {/if}
  </svelte:fragment>
  <div id="issue-name" class="m-3 clear-mins">
    <EditBox
      focusIndex={1}
      bind:value={object.title}
      placeholder={tracker.string.IssueTitlePlaceholder}
      format="text-multiline"
      on:keydown={(event) => {
        handleIssueTitleKeyDown(event, () => {
          // Focus the description directly; moving to the next focus manager element kept the
          // focus on the title in the browser checks.
          if (descriptionBox != null) descriptionBox.focus()
          else manager.next(1)
        })
      }}
      kind={'large-style'}
      autoFocus
      fullSize
    />
  </div>
  {#if confirmedIssue !== undefined}
    <a href={generateIssueShortLink(confirmedIssue.identifier)} target="_blank" rel="noopener" on:click={keepDraft}>
      <Label label={tracker.string.OpenSavedIssue} params={{ id: confirmedIssue.identifier }} />
    </a>
  {/if}
  <div id="issue-description">
    {#key [objectId, appliedTemplateId]}
      <AttachmentStyledBox
        bind:this={descriptionBox}
        focusIndex={2}
        objectId={object._id}
        {shouldSaveDraft}
        deferAttachmentCompletion
        _class={tracker.class.Issue}
        space={_space}
        alwaysEdit
        showButtons={false}
        kind={'indented'}
        isScrollable={false}
        kitOptions={{
          reference: true,
          lists: {
            todoItem: true,
            todoList: true
          }
        }}
        enableAttachments={false}
        bind:content={object.description}
        placeholder={tracker.string.IssueDescriptionPlaceholder}
        on:changeSize={() => dispatch('changeContent')}
        on:attach={(ev) => {
          if (ev.detail.action === 'saved') {
            object.attachments = ev.detail.value
          }
        }}
        on:attachments={(ev) => {
          if (ev.detail.size > 0) attachments = ev.detail.values
          else if (ev.detail.size === 0 && ev.detail.values != null) {
            attachments.clear()
            attachments = attachments
          }
        }}
      />
    {/key}
  </div>
  {#if _space}
    <SubIssues
      bind:this={subIssuesComponent}
      projectId={_space}
      project={currentProject}
      milestone={object.milestone}
      component={object.component}
      retainDraftUploads={object.sent !== undefined}
      bind:subIssues={object.subIssues}
    />
  {/if}
  <DocCreateExtComponent manager={docCreateManager} kind={'body'} space={currentProject} props={extraProps} />
  <svelte:fragment slot="pool">
    <div id="status-editor">
      {#if kind !== undefined}
        <StatusEditor
          focusIndex={3}
          value={{ ...object, kind }}
          kind={'regular'}
          size={'large'}
          defaultIssueStatus={currentProject?.defaultIssueStatus}
          shouldShowLabel={true}
          short
          on:refocus={() => {
            manager.setFocusPos(3)
          }}
          on:change={({ detail }) => {
            if (object.status !== detail) {
              object.status = detail
            }
          }}
        />
      {/if}
    </div>
    <div id="priority-editor">
      <PriorityEditor
        focusIndex={4}
        value={object}
        shouldShowLabel
        isEditable
        kind={'regular'}
        size={'large'}
        justify="center"
        on:change={({ detail }) => {
          object.priority = detail
          manager.setFocusPos(4)
        }}
      />
    </div>
    <div id="assignee-editor">
      <AssigneeEditor
        focusIndex={5}
        {object}
        required={assigneeRequired}
        kind={'regular'}
        size={'large'}
        short
        on:change={({ detail }) => {
          isAssigneeTouched = true
          object.assignee = detail
          manager.setFocusPos(5)
        }}
      />
    </div>
    <Component
      is={tags.component.TagsDropdownEditor}
      props={{
        focusIndex: 6,
        items: object.labels,
        key,
        targetClass: tracker.class.Issue,
        countLabel: tracker.string.NumberLabels,
        kind: 'regular',
        size: 'large'
      }}
      on:open={(evt) => {
        addTagRef(evt.detail)
      }}
      on:delete={(evt) => {
        object.labels = object.labels.filter((it) => it.tag !== evt.detail._id)
      }}
    />
    <ComponentSelector
      focusIndex={7}
      value={object.component}
      space={_space}
      onChange={handleComponentIdChanged}
      isEditable={true}
      kind={'regular'}
      size={'large'}
    />
    <div id="estimation-editor" class="new-line">
      <EstimationEditor focusIndex={8} kind={'regular'} size={'large'} value={object} />
    </div>
    <div id="milestone-editor" class="new-line">
      <MilestoneSelector
        focusIndex={9}
        value={object.milestone}
        space={_space}
        onChange={handleMilestoneIdChanged}
        kind={'regular'}
        size={'large'}
        short
      />
    </div>
    <div id="duedate-editor" class="new-line">
      <DatePresenter
        focusIndex={10}
        bind:value={object.dueDate}
        labelNull={tracker.string.DueDate}
        kind={'regular'}
        size={'large'}
        editable
      />
    </div>
    <div id="parentissue-editor" class="new-line">
      <Button
        focusIndex={11}
        icon={tracker.icon.Parent}
        label={object.parentIssue != null ? tracker.string.RemoveParent : tracker.string.SetParent}
        kind={'regular'}
        size={'large'}
        notSelected={object.parentIssue === undefined}
        on:click={object.parentIssue != null ? clearParentIssue : setParentIssue}
      />
    </div>
    <DocCreateExtComponent manager={docCreateManager} kind={'pool'} space={currentProject} props={extraProps} />
  </svelte:fragment>
  <svelte:fragment slot="attachments">
    {#each messageAttachments as file}
      <AttachmentPresenter
        value={file}
        showPreview
        removable
        on:remove={() => {
          messageAttachments = messageAttachments.filter((it) => it !== file)
        }}
      />
    {/each}
    {#if attachments.size > 0}
      {#each Array.from(attachments.values()) as attachment}
        <AttachmentPresenter
          value={attachment}
          showPreview
          removable
          on:remove={(result) => {
            if (result.detail !== undefined) descriptionBox?.removeAttachmentById(result.detail._id)
          }}
        />
      {/each}
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="footer">
    <Button
      focusIndex={12}
      icon={IconAttachment}
      iconProps={{ fill: 'var(--theme-dark-color)' }}
      size={'large'}
      kind={'ghost'}
      on:click={() => {
        descriptionBox?.handleAttach()
      }}
    />
    <DocCreateExtComponent manager={docCreateManager} kind={'footer'} space={currentProject} props={extraProps} />
  </svelte:fragment>
  <svelte:fragment slot="buttons">
    <DocCreateExtComponent manager={docCreateManager} kind={'buttons'} space={currentProject} props={extraProps} />
  </svelte:fragment>
  <svelte:fragment slot="after-buttons" let:handleOkClick let:okProcessing let:focusIndex let:canSave let:okLabel>
    {#if confirmedIssue !== undefined}
      <Button
        loading={okProcessing}
        {focusIndex}
        disabled={canSave !== true || okProcessing}
        label={tracker.string.CreateAsNewIssue}
        kind="primary"
        size="large"
        on:click={() => requestNewIssue(handleOkClick)}
      />
    {:else}
      <DocCreateExtComponent
        manager={docCreateManager}
        kind={'createButton'}
        space={currentProject}
        props={{
          ...extraProps,
          handleOkClick,
          okProcessing,
          focusIndex,
          canSave,
          okLabel
        }}
      >
        <Button
          loading={okProcessing}
          focusIndex={10001}
          disabled={canSave !== true}
          label={copyingAttachments !== undefined ? tracker.string.CopyingAttachments : okLabel}
          labelParams={copyingAttachments ?? {}}
          kind={'primary'}
          size={'large'}
          on:click={handleOkClick}
        />
      </DocCreateExtComponent>
    {/if}
  </svelte:fragment>
</Card>
