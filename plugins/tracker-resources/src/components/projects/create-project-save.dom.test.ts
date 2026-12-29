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

type Editor = 'Members' | 'Owners' | 'role'

interface Form {
  target: HTMLElement
  operations: { createDoc: jest.Mock, commit: jest.Mock, notMatch: jest.Mock }
  createMixin: jest.Mock
  findAllPage: jest.Mock
  assign: (editor: Editor, accounts: string[]) => Promise<void>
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

type Services = Pick<Form, 'operations' | 'createMixin' | 'findAllPage' | 'showPopup'>

// The components are compiled once. Their services change with every form.
let CreateProject: ComponentConstructor
let services: Services
const editors = new Map<string, (accounts: string[]) => void>()

beforeAll(() => {
  CreateProject = compileForm()
}, 60_000)

function compileForm (): ComponentConstructor {
  const runtime = componentRuntime()
  const { evaluate: compile } = runtime
  const stub = (name: string, source: string): unknown =>
    compile(source, resolve(__dirname, `CreateProjectSave${name}.svelte`)).default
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

  const Toggle = stub(
    'Toggle',
    '<script>export let id = ""; export let on = false</script><input type="checkbox" {id} bind:checked={on} />'
  )
  runtime.modules.set('account-editors', { editors })
  const AccountArrayEditor = stub(
    'AccountArrayEditor',
    `<script>
      import { editors } from 'account-editors'
      export let label
      export let onChange
      export let includeItems = undefined
      $: editors.set(includeItems === undefined ? label : 'role', onChange)
    </script>`
  )

  const client = {
    apply: () => services.operations,
    createMixin: async (...args: unknown[]) => await services.createMixin(...args),
    findAllPage: async (...args: unknown[]) => await services.findAllPage(...args),
    getHierarchy: () => ({
      as: (doc: Record<string, unknown>, mixin: string) => doc[mixin] ?? {},
      clone: (value: unknown) => (Array.isArray(value) ? [...value] : value)
    })
  }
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
    Toggle,
    deviceOptionsStore: store({ isMobile: false }),
    getColorNumberByText: () => 0,
    getFocusManager: () => undefined,
    getPlatformColorDef: () => ({ icon: 'color' }),
    getPlatformColorForTextDef: () => ({ icon: 'color' }),
    resizeObserver: () => {},
    showPopup: (...args: unknown[]) => services.showPopup(...args),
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
        if (_class === 'Role') publish([{ _id: 'lead', name: 'Lead' }])
        else publish(query.private === false ? [existing] : [])
      },
      unsubscribe: () => {}
    }),
    getClient: () => client
  })
  runtime.modules.set('@hcengineering/core', {
    default: ids(),
    AccountRole: { Guest: 'Guest' },
    SortingOrder: { Ascending: 1 },
    generateId: () => `project-${services.operations.createDoc.mock.calls.length + 1}`,
    getCurrentAccount: () => ({ uuid: 'account' }),
    notEmpty: (value: unknown) => value != null,
    setWorkspaceGuestAutoJoinRoles: (roles: string[]) => roles
  })
  runtime.modules.set('@hcengineering/contact-resources', {
    AccountArrayEditor,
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
  runtime.modules.set('fast-equals', {
    deepEqual: (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
  })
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

  return runtime.load(resolve(__dirname, 'CreateProject.svelte')).default as ComponentConstructor
}

function openForm (): Form {
  const operations = {
    createDoc: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue({ result: true }),
    notMatch: jest.fn().mockReturnThis()
  }
  const createMixin = jest.fn().mockResolvedValue(undefined)
  // By default the server returns what was written.
  const findAllPage = jest.fn(async () => {
    const [_id, , , mixin, attributes] = createMixin.mock.calls[0]
    return { docs: [{ _id, [mixin]: attributes }] }
  })
  const showPopup = jest.fn()
  services = { operations, createMixin, findAllPage, showPopup }
  editors.clear()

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
    findAllPage,
    assign: async (editor, accounts) => {
      const change = editors.get(editor)
      if (change === undefined) throw new Error(`Editor ${editor} was not rendered`)
      change(accounts)
      await settle()
    },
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

describe('role assignments of a new project', () => {
  async function formWithRole (): Promise<Form> {
    const form = openForm()
    await form.type('project-title', 'Website')
    await form.assign('Members', ['account', 'colleague'])
    await form.assign('role', ['colleague', 'account'])
    return form
  }

  function expectRolesReported (form: Form, message: string): void {
    expect(form.closed).toHaveBeenCalledTimes(1)
    expect(form.showPopup).toHaveBeenCalledTimes(1)
    expect(form.showPopup).toHaveBeenLastCalledWith('MessageBox', expect.objectContaining({ message }))
    expect(form.createMixin).toHaveBeenCalledTimes(1)
    expect(form.operations.commit).toHaveBeenCalledTimes(1)
  }

  it('closes without a message when the server returns the selected roles in any order', async () => {
    const form = await formWithRole()
    form.findAllPage.mockResolvedValueOnce({
      docs: [{ _id: 'project-1', 'target-class': { lead: ['account', 'colleague'] } }]
    })
    await form.save()
    expect(form.createMixin.mock.calls[0].slice(3)).toEqual(['target-class', { lead: ['colleague', 'account'] }])
    expect(form.findAllPage.mock.calls).toEqual([['Project', { _id: 'project-1' }, { limit: 1 }]])
    expect(form.closed).toHaveBeenCalledTimes(1)
    expect(form.showPopup).not.toHaveBeenCalled()
  })

  it.each([
    ['has no roles', [{ _id: 'project-1' }]],
    ['misses a member', [{ _id: 'project-1', 'target-class': { lead: ['account'] } }]]
  ])('reports roles that were accepted but not saved when the stored project %s', async (_, docs) => {
    const form = await formWithRole()
    form.findAllPage.mockResolvedValueOnce({ docs })
    await form.save()
    expectRolesReported(form, 'ProjectRolesNotSavedDescription')
  })

  it.each([
    ['the read fails', async () => await Promise.reject(new Error('connection lost'))],
    ['the project is not returned', async () => ({ docs: [] })]
  ])('reports roles as not confirmed when %s', async (_, read) => {
    const form = await formWithRole()
    form.findAllPage.mockImplementationOnce(read)
    await form.save()
    expectRolesReported(form, 'ProjectRolesNotConfirmedDescription')
  })

  it('writes the roles and members chosen at the time of saving', async () => {
    const form = await formWithRole()
    let finish: (value: { result: boolean }) => void = () => {}
    form.operations.commit.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    await form.save()
    await form.assign('Members', ['account'])
    finish({ result: true })
    await settle()

    expect(form.operations.createDoc.mock.calls[0][2].members).toEqual(['account', 'colleague'])
    expect(form.createMixin.mock.calls[0][4]).toEqual({ lead: ['colleague', 'account'] })
    expect(form.showPopup).not.toHaveBeenCalled()
  })

  it('reports roles as not confirmed when the creator cannot see the private project', async () => {
    const form = openForm()
    await form.type('project-title', 'Website')
    await form.assign('Owners', ['colleague'])
    await form.assign('Members', ['colleague'])
    await form.assign('role', ['colleague'])
    form.input('project-private').click()
    await settle()
    await form.save()

    expect(form.operations.createDoc.mock.calls[0][2]).toMatchObject({
      private: true,
      members: ['colleague'],
      owners: ['colleague']
    })
    expect(form.createMixin.mock.calls[0][4]).toEqual({ lead: ['colleague'] })
    expect(form.findAllPage).not.toHaveBeenCalled()
    expectRolesReported(form, 'ProjectRolesNotConfirmedDescription')
  })

  it('does not read the project back when no role was selected', async () => {
    const form = openForm()
    await form.type('project-title', 'Website')
    await form.save()
    expect(form.closed).toHaveBeenCalledTimes(1)
    expect(form.findAllPage).not.toHaveBeenCalled()
    expect(form.showPopup).not.toHaveBeenCalled()
  })
})
