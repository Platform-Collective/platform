/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import * as platform from '@hcengineering/platform'
import { findSimilarProjects, getProjectMatchKeys, HIGH_PROJECT_SIMILARITY } from '../../project-similarity'

interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

const { componentRuntime } = require('../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
  }
}

interface Form {
  target: HTMLElement
  operations: { createDoc: jest.Mock, commit: jest.Mock, notMatch: jest.Mock }
  createMixin: jest.Mock
  showPopup: jest.Mock
  closed: jest.Mock
  input: (id: string) => HTMLInputElement
  type: (id: string, value: string) => Promise<void>
  save: () => Promise<void>
  answer: (confirmed: boolean | undefined) => Promise<void>
}

const existing = {
  _id: 'budget',
  name: 'Marketing budget',
  identifier: 'OTHER',
  private: false,
  members: [],
  owners: []
}

/** Every string or icon id of a plugin reads as its own name. */
function ids (): Record<string, unknown> {
  const names = new Proxy({}, { get: (_, name) => String(name) })
  return new Proxy({}, { get: () => names })
}

function store (value: unknown): { subscribe: (run: (value: unknown) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

let mounted: MountedComponent | undefined

function openForm (): Form {
  const runtime = componentRuntime()
  const stub = (name: string, source: string): unknown =>
    runtime.evaluate(source, resolve(__dirname, `CreateProjectSave${name}.svelte`)).default
  const Empty = stub('Empty', '<span />')
  const Slot = stub('Slot', '<slot />')
  const Label = stub('Label', '<script>export let label</script>{label}')
  const Status = stub('Status', '<script>export let status</script>{status.params.message}')
  const Button = stub(
    'Button',
    '<script>export let label = ""; export let disabled = false</script><button {disabled} on:click>{label}</button>'
  )
  const EditBox = stub(
    'EditBox',
    '<script>export let id = ""; export let value</script><input {id} bind:value on:input />'
  )

  const operations = {
    createDoc: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue({ result: true }),
    notMatch: jest.fn().mockReturnThis()
  }
  const createMixin = jest.fn().mockResolvedValue(undefined)
  const client = {
    apply: () => operations,
    createMixin,
    getHierarchy: () => ({ clone: (value: unknown) => (Array.isArray(value) ? [...value] : value) })
  }
  const showPopup = jest.fn()
  const presentation = ids()

  runtime.modules.set('@hcengineering/platform', platform)
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } })
  runtime.modules.set('..', { default: presentation })
  runtime.modules.set('./icons/Forward.svelte', { default: Empty })
  runtime.modules.set('@hcengineering/ui', {
    Button,
    Component: Empty,
    EditBox,
    IconBack: 'back',
    IconClose: 'close',
    Label,
    Scroller: Slot,
    Status,
    Toggle: Empty,
    deviceOptionsStore: store({ isMobile: false }),
    getColorNumberByText: () => 0,
    getFocusManager: () => undefined,
    getPlatformColorDef: () => ({ icon: 'color' }),
    getPlatformColorForTextDef: () => ({ icon: 'color' }),
    resizeObserver: () => {},
    showPopup,
    themeStore: store({ dark: false })
  })
  const Card = runtime.load(
    resolve(__dirname, '../../../../../packages/presentation/src/components/Card.svelte')
  ).default

  runtime.modules.set('@hcengineering/presentation', {
    default: presentation,
    Card,
    IconWithEmoji: 'IconWithEmoji',
    MessageBox: 'MessageBox',
    createQuery: () => ({
      query: (_class: string, query: { private?: boolean }, publish: (result: object[]) => void) => {
        publish(query.private === false ? [existing] : [])
      },
      unsubscribe: () => {}
    }),
    getClient: () => client
  })
  runtime.modules.set('@hcengineering/core', {
    default: ids(),
    AccountRole: { Guest: 'Guest' },
    SortingOrder: { Ascending: 1 },
    generateId: jest.fn(() => `project-${operations.createDoc.mock.calls.length + 1}`),
    getCurrentAccount: () => ({ uuid: 'account' }),
    notEmpty: (value: unknown) => value != null,
    setWorkspaceGuestAutoJoinRoles: (roles: string[]) => roles
  })
  runtime.modules.set('@hcengineering/contact-resources', {
    AccountArrayEditor: Empty,
    AssigneeBox: Empty,
    employeeRefByAccountUuidStore: store(new Map()),
    getAnonymousRefs: () => []
  })
  runtime.modules.set('@hcengineering/task', { default: ids() })
  runtime.modules.set('@hcengineering/task-resources', {
    taskTypeStore: store(new Map()),
    typeStore: store(new Map([['workflow', { _id: 'workflow', members: [], targetClass: 'target-class' }]]))
  })
  runtime.modules.set('@hcengineering/tracker', {
    TimeReportDayType: { PreviousWorkDay: 'PreviousWorkDay' },
    TrackerEvents: { ProjectCreated: 'ProjectCreated' }
  })
  runtime.modules.set('@hcengineering/view', { default: ids() })
  runtime.modules.set('@hcengineering/view-resources', { IconPicker: 'IconPicker' })
  runtime.modules.set('fast-equals', { deepEqual: Object.is })
  runtime.modules.set('../../plugin', { default: ids() })
  runtime.modules.set('../../issue-field-requirements', { isIssueFieldRequired: () => false })
  runtime.modules.set('../../project-similarity', { findSimilarProjects, getProjectMatchKeys, HIGH_PROJECT_SIMILARITY })
  runtime.modules.set('./SimilarProjects.svelte', { default: Empty })
  runtime.modules.set('./WorkingDaysEditor.svelte', { default: Empty })
  runtime.modules.set('../issues/StatusSelector.svelte', { default: Empty })
  runtime.modules.set('../gantt/lib/working-days-editor', { workingDaysUpdate: () => undefined })
  runtime.modules.set('../issues/timereport/working-hours', {
    DEFAULT_HOURS_PER_DAY: 8,
    hoursPerDayUpdate: () => undefined,
    normalizeHoursPerDay: () => undefined
  })

  const CreateProject = runtime.load(resolve(__dirname, 'CreateProject.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  mounted = new CreateProject({ target, props: { fixedProjectType: 'workflow' } })
  const closed = jest.fn()
  mounted.$on('close', (event) => closed(event.detail))

  const input = (id: string): HTMLInputElement => {
    const element = target.querySelector<HTMLInputElement>(`#${id}`)
    if (element === null) throw new Error(`Field ${id} was not rendered`)
    return element
  }
  return {
    target,
    operations,
    createMixin,
    showPopup,
    closed,
    input,
    type: async (id, value) => {
      input(id).value = value
      input(id).dispatchEvent(new Event('input'))
      await settle()
    },
    save: async () => {
      const button = Array.from(target.querySelectorAll('button')).find((item) => item.textContent === 'Create')
      if (button === undefined) throw new Error('The create button was not rendered')
      button.click()
      await settle()
    },
    answer: async (confirmed) => {
      showPopup.mock.calls[showPopup.mock.calls.length - 1][3](confirmed)
      await settle()
    }
  }
}

afterEach(() => {
  mounted?.$destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

describe.each([
  ['without confirmation', 'Website', false],
  ['after confirming a similar project', 'Budget marketing', true]
])('saving a new project %s', (_, title, asks) => {
  async function submit (form: Form): Promise<void> {
    const questions = (): number =>
      form.showPopup.mock.calls.filter(([, props]) => props.message === 'ConfirmSimilarProject').length
    const before = questions()
    await form.save()
    expect(questions()).toBe(before + (asks ? 1 : 0))
    if (asks) await form.answer(true)
  }

  it('shows a rejected save, keeps the input and succeeds on the next attempt', async () => {
    const form = openForm()
    await form.type('project-title', title)
    await form.type('project-identifier', 'WEB')
    form.operations.commit.mockRejectedValueOnce(new Error('connection lost'))

    await submit(form)
    expect(form.target.querySelector('[role="alert"]')?.textContent).toContain('connection lost')
    expect(form.input('project-title').value).toBe(title)
    expect(form.input('project-identifier').value).toBe('WEB')
    expect(form.closed).not.toHaveBeenCalled()
    expect(form.createMixin).not.toHaveBeenCalled()

    await submit(form)
    expect(form.target.querySelector('[role="alert"]')).toBeNull()
    expect(form.operations.commit).toHaveBeenCalledTimes(2)
    expect(form.operations.createDoc.mock.calls[1][2]).toMatchObject({ name: title, identifier: 'WEB' })
    expect(form.createMixin).toHaveBeenCalledTimes(1)
    expect(form.closed.mock.calls).toEqual([[form.operations.createDoc.mock.calls[1][3]]])
  })

  it('closes the form and names the problem when only the roles could not be saved', async () => {
    const form = openForm()
    await form.type('project-title', title)
    form.createMixin.mockRejectedValueOnce(new Error('connection lost'))

    await submit(form)
    expect(form.closed.mock.calls).toEqual([[form.operations.createDoc.mock.calls[0][3]]])
    expect(form.showPopup).toHaveBeenLastCalledWith(
      'MessageBox',
      expect.objectContaining({ message: 'ProjectRolesNotSavedDescription' })
    )

    await form.save()
    expect(form.operations.createDoc).toHaveBeenCalledTimes(1)
  })
})

it.each([false, undefined])('writes nothing when the confirmation is closed with %s', async (answer) => {
  const form = openForm()
  await form.type('project-title', 'Budget marketing')
  await form.save()
  await form.answer(answer)
  expect(form.operations.createDoc).not.toHaveBeenCalled()
  expect(form.operations.commit).not.toHaveBeenCalled()
  expect(form.closed).not.toHaveBeenCalled()

  // The form can still be saved afterwards.
  await form.save()
  await form.answer(true)
  expect(form.operations.commit).toHaveBeenCalledTimes(1)
})
