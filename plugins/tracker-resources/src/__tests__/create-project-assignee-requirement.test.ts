// SPDX-License-Identifier: EPL-2.0

import type { AccountUuid, Ref } from '@hcengineering/core'
import type { Asset } from '@hcengineering/platform'
import type { ProjectType } from '@hcengineering/task'
import { TimeReportDayType, type IssueStatus, type Project } from '@hcengineering/tracker'
import { readFileSync } from 'fs'
import { join } from 'path'
import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'
import { runInNewContext } from 'vm'
import { isIssueFieldRequired } from '../issue-field-requirements'
import { findSimilarProjects, getProjectMatchKeys, HIGH_PROJECT_SIMILARITY } from '../project-similarity'

interface CardProps {
  okAction: () => Promise<void>
}

interface ToggleProps {
  inputLabelledBy?: string
  on: boolean
}

interface ToggleBinding {
  props: ToggleProps
  bindings: Record<string, (value: boolean) => void>
}

interface ProjectOperations {
  createDoc: jest.Mock
  commit: jest.Mock
  notMatch: jest.Mock
}

interface ProjectClient {
  update: jest.Mock
}

interface CreateProjectHarness {
  client: ProjectClient
  operations: ProjectOperations
  save: () => Promise<void>
  setRequireAssignee: (value: boolean) => void
}

let componentCode: string

beforeAll(async () => {
  const filename = join(__dirname, '../components/projects/CreateProject.svelte')
  const source = await preprocess(
    readFileSync(filename, 'utf8'),
    {
      script: ({ content }) => ({
        code: transpileModule(content, {
          compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
        }).outputText
      }),
      style: () => ({ code: '' })
    },
    { filename }
  )
  componentCode = transpileModule(compile(source.code, { filename, generate: 'ssr' }).js.code, {
    compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.CommonJS, esModuleInterop: true }
  }).outputText
}, 30000)

function store (value: unknown): { subscribe: (publish: (value: unknown) => void) => () => void } {
  return {
    subscribe: (publish: (value: unknown) => void) => {
      publish(value)
      return () => {}
    }
  }
}

function projectFixture (issueFieldRequirements?: { assignee: boolean }): Project {
  return {
    _id: 'project' as Ref<Project>,
    name: 'Existing project',
    description: '',
    identifier: 'OLD',
    type: 'workflow' as Ref<ProjectType>,
    private: false,
    members: ['account' as AccountUuid],
    owners: ['account' as AccountUuid],
    autoJoin: false,
    defaultIssueStatus: 'status' as Ref<IssueStatus>,
    defaultTimeReportDay: TimeReportDayType.PreviousWorkDay,
    icon: 'Home' as Asset,
    color: 0,
    ...(issueFieldRequirements !== undefined ? { issueFieldRequirements } : {})
  } as unknown as Project
}

function renderCreateProject (project?: Project): CreateProjectHarness {
  let card: CardProps | undefined
  let requireAssigneeToggle: ToggleBinding | undefined
  const operations: ProjectOperations = {
    createDoc: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue({ result: true }),
    notMatch: jest.fn()
  }
  operations.notMatch.mockReturnValue(operations)
  const hierarchy = {
    as: (value: unknown) => value,
    clone: (value: unknown) => (Array.isArray(value) ? [...value] : value)
  }
  const client = {
    apply: () => operations,
    createMixin: jest.fn().mockResolvedValue(undefined),
    getHierarchy: () => hierarchy,
    update: jest.fn().mockResolvedValue(undefined),
    updateMixin: jest.fn().mockResolvedValue(undefined)
  }
  const projectType = {
    _id: 'workflow',
    autoJoin: false,
    members: [],
    targetClass: 'target-class'
  }
  const dependencies: Record<string, unknown> = {
    'svelte/internal': {
      add_attribute: () => '',
      create_ssr_component: (render: unknown) => render,
      each: (items: unknown[], render: (item: unknown) => string) => items.map(render).join(''),
      escape: String,
      null_to_empty: (value: unknown) => value,
      subscribe: (
        value: { subscribe: (publish: (value: unknown) => void) => () => void },
        publish: (value: unknown) => void
      ) => value.subscribe(publish),
      validate_component: (component: string) => ({
        $$render: (
          _result: unknown,
          props: CardProps & ToggleProps,
          bindings: Record<string, (value: boolean) => void>,
          slots: Record<string, () => string>
        ) => {
          if (component === 'Card') {
            card = props
            return slots.default?.() ?? ''
          }
          if (component === 'Toggle' && props.inputLabelledBy === 'project-require-assignee-label') {
            requireAssigneeToggle = { props, bindings }
          }
          return ''
        }
      })
    },
    svelte: { createEventDispatcher: () => jest.fn(), onMount: jest.fn() },
    '@hcengineering/analytics': { Analytics: { handleEvent: jest.fn() } },
    '@hcengineering/contact-resources': {
      AccountArrayEditor: 'AccountArrayEditor',
      AssigneeBox: 'AssigneeBox',
      employeeRefByAccountUuidStore: store(new Map()),
      getAnonymousRefs: () => []
    },
    '@hcengineering/core': {
      AccountRole: { Guest: 'Guest' },
      class: { Role: 'Role' },
      generateId: () => 'new-project',
      getCurrentAccount: () => ({ uuid: 'account' }),
      SortingOrder: { Ascending: 'ascending' },
      notEmpty: (value: unknown) => value != null,
      setWorkspaceGuestAutoJoinRoles: (roles: string[]) => roles,
      space: { Space: 'Space' },
      string: {
        AutoJoin: 'AutoJoin',
        AutoJoinDescr: 'AutoJoinDescr',
        AutoJoinGuests: 'AutoJoinGuests',
        AutoJoinGuestsDescr: 'AutoJoinGuestsDescr',
        Owners: 'Owners'
      }
    },
    '@hcengineering/platform': { getEmbeddedLabel: (label: string) => label },
    '@hcengineering/presentation': {
      Card: 'Card',
      IconWithEmoji: 'IconWithEmoji',
      createQuery: () => ({
        query: (_class: unknown, _query: unknown, publish: (result: object[]) => void) => {
          publish([])
        },
        unsubscribe: () => {}
      }),
      getClient: () => client,
      string: {
        Create: 'Create',
        MakePrivate: 'MakePrivate',
        MakePrivateDescription: 'MakePrivateDescription',
        Save: 'Save'
      }
    },
    '@hcengineering/task': {
      component: { ProjectTypeSelector: 'ProjectTypeSelector' },
      string: { ProjectType: 'ProjectType' }
    },
    '@hcengineering/task-resources': {
      taskTypeStore: store(new Map()),
      typeStore: store(new Map([['workflow', projectType]]))
    },
    '@hcengineering/tracker': {
      TimeReportDayType: { PreviousWorkDay: 'PreviousWorkDay' },
      TrackerEvents: { ProjectCreated: 'ProjectCreated' }
    },
    '@hcengineering/ui': {
      Button: 'Button',
      Component: 'Component',
      EditBox: 'EditBox',
      Label: 'Label',
      Toggle: 'Toggle',
      getColorNumberByText: () => 0,
      getPlatformColorDef: () => ({ icon: 'color' }),
      getPlatformColorForTextDef: () => ({ icon: 'color' }),
      showPopup: jest.fn(),
      themeStore: store({ dark: false })
    },
    '@hcengineering/view': {
      ids: { IconWithEmoji: 'IconWithEmoji' },
      string: { RoleLabel: 'RoleLabel' }
    },
    '@hcengineering/view-resources': { IconPicker: 'IconPicker' },
    'fast-equals': { deepEqual: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right) },
    '../../issue-field-requirements': { isIssueFieldRequired },
    '../../project-similarity': { findSimilarProjects, getProjectMatchKeys, HIGH_PROJECT_SIMILARITY },
    '../../plugin': {
      class: { Issue: 'Issue', Project: 'Project' },
      descriptors: { ProjectType: 'ProjectType' },
      icon: { Home: 'Home' },
      string: {
        Assignee: 'Assignee',
        ChooseIcon: 'ChooseIcon',
        DefaultAssignee: 'DefaultAssignee',
        DefaultIssueStatus: 'DefaultIssueStatus',
        EditProject: 'EditProject',
        HoursPerDay: 'HoursPerDay',
        HoursPerDayDescription: 'HoursPerDayDescription',
        Identifier: 'Identifier',
        IdentifierExists: 'IdentifierExists',
        IssueDescriptionPlaceholder: 'IssueDescriptionPlaceholder',
        Members: 'Members',
        NewProject: 'NewProject',
        ProjectIdentifierPlaceholder: 'ProjectIdentifierPlaceholder',
        ProjectTitle: 'ProjectTitle',
        ProjectTitlePlaceholder: 'ProjectTitlePlaceholder',
        RequireAssignee: 'RequireAssignee',
        Unassigned: 'Unassigned',
        UsedInIssueIDs: 'UsedInIssueIDs',
        WorkingDaysDescription: 'WorkingDaysDescription',
        WorkingDaysTitle: 'WorkingDaysTitle'
      }
    },
    '../gantt/lib/working-days-editor': { workingDaysUpdate: () => undefined },
    '../issues/timereport/working-hours': {
      DEFAULT_HOURS_PER_DAY: 8,
      hoursPerDayUpdate: () => undefined,
      normalizeHoursPerDay: (value: unknown) => value
    },
    '../issues/StatusSelector.svelte': 'StatusSelector',
    './SimilarProjects.svelte': 'SimilarProjects',
    './WorkingDaysEditor.svelte': 'WorkingDaysEditor'
  }
  const exports = {
    default: (_result: object, _props: object, _bindings: object, _slots: object) => ''
  }
  runInNewContext(componentCode, {
    exports,
    require: (id: string) => {
      if (!(id in dependencies)) throw new Error(`Unexpected component dependency: ${id}`)
      return dependencies[id]
    }
  })
  exports.default({}, { project, fixedProjectType: 'workflow', namePlaceholder: 'New project' }, {}, {})
  if (card === undefined) throw new Error('Card was not rendered')
  if (requireAssigneeToggle === undefined) throw new Error('Require assignee toggle was not rendered')
  const toggle = requireAssigneeToggle
  const save = card.okAction
  return {
    client,
    operations,
    save,
    setRequireAssignee: (value: boolean) => {
      const binding = toggle.bindings.on
      if (binding === undefined) throw new Error('Require assignee toggle binding was not compiled')
      binding(value)
    }
  }
}

describe('CreateProject assignee requirement persistence', () => {
  it('omits issueFieldRequirements for a new project when requireAssignee is off', async () => {
    const { operations, save, setRequireAssignee } = renderCreateProject()
    setRequireAssignee(false)

    await save()

    expect(operations.createDoc).toHaveBeenCalledTimes(1)
    expect(operations.createDoc.mock.calls[0][2]).not.toHaveProperty('issueFieldRequirements')
  })

  it('stores assignee true for a new project when requireAssignee is on', async () => {
    const { operations, save, setRequireAssignee } = renderCreateProject()
    setRequireAssignee(true)

    await save()

    expect(operations.createDoc).toHaveBeenCalledTimes(1)
    expect(operations.createDoc.mock.calls[0][2]).toMatchObject({ issueFieldRequirements: { assignee: true } })
  })

  it('does not update issueFieldRequirements for an untouched legacy project', async () => {
    const { client, save } = renderCreateProject(projectFixture())

    await save()

    expect(client.update).not.toHaveBeenCalled()
  })

  it('stores assignee true when requireAssignee is enabled on a legacy project', async () => {
    const project = projectFixture()
    const { client, save, setRequireAssignee } = renderCreateProject(project)
    setRequireAssignee(false)
    setRequireAssignee(true)

    await save()

    expect(client.update).toHaveBeenCalledWith(project, { issueFieldRequirements: { assignee: true } })
  })

  it('stores assignee false when requireAssignee is disabled on an existing project', async () => {
    const project = projectFixture({ assignee: true })
    const { client, save, setRequireAssignee } = renderCreateProject(project)
    setRequireAssignee(false)

    await save()

    expect(client.update).toHaveBeenCalledWith(project, { issueFieldRequirements: { assignee: false } })
  })
})
