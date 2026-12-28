/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import * as platform from '@hcengineering/platform'

interface MountedComponent {
  $destroy: () => void
}

interface ComponentOptions {
  target: HTMLElement
  props: Record<string, unknown>
}

type ComponentConstructor = new (options: ComponentOptions) => MountedComponent

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

type Strings = Record<string, string | Record<string, string>>

interface DepartmentFixture {
  _id: string
  name: string
  parent?: string
  members: string[]
  teamLead: string | null
  managers: string[]
}

interface StaffFixture {
  _id: string
  name: string
  department: string
  active: boolean
}

interface CalendarDay {
  year: number
  month: number
  day: number
}

interface Store<T> {
  subscribe: (run: (value: T) => void) => () => void
  update: (updater: (value: T) => T) => void
}

interface ThemeOptions {
  language: string
}

interface DeviceOptions {
  isMobile: boolean
  isPortrait: boolean
  minWidth: number
  navigator: {
    visible: boolean
    direction: 'vertical' | 'horizontal'
    float: boolean
  }
}

/** What the components read from the client; every person is a member of exactly one department. */
interface TestClient {
  findOne: (_class: unknown, query: { _id: string }) => Promise<DepartmentFixture | undefined>
  getHierarchy: () => TestHierarchy
}

interface TestHierarchy {
  hasMixin: () => boolean
  as: (employee: StaffFixture) => { department: string }
}

/** A popup a component asks for; its properties are what the application would show. */
interface PopupRequest {
  component: unknown
  props: {
    params: Record<string, string>
  }
}

type AddMember = (client: TestClient, employee: StaffFixture, department: DepartmentFixture) => Promise<void>

type Placement = 'desktop' | 'narrow navigation'

/** Services the HR components ask for while the views are shown. */
interface Services {
  /** Placement of the navigation, which follows the device options. */
  placement: Placement
  client: TestClient
  /** Popups the components ask for, most recent last. */
  popups: PopupRequest[]
}

interface ServiceStubs {
  leaf: ComponentConstructor
  slot: ComponentConstructor
  themeStore: Store<ThemeOptions>
}

interface HrView {
  /** Names of the tree rows: the root, followed by the rows nested below it. */
  treeNames: () => string[]
  /** Titles of the department card, followed by the cards nested in it. */
  cardNames: () => string[]
  /** Title of the plan above the days of the month: the department the plan shows. */
  planTitle: () => string
  /** Departments named below the persons of the plan, in the order of the rows. */
  memberDepartments: () => string[]
  /** Texts of the department presenter: the root, then the department nested in it. */
  presenterNames: () => string[]
  /** Departments named in the question asked before a person is moved to the target. */
  moveQuestion: (employee: string, target: string) => Promise<Record<string, string>>
  /** True when the navigation floats, as it does on narrow screens. */
  floating: () => boolean
  switchLanguage: (language: string) => Promise<void>
  destroy: () => void
}

const { resolve: resolvePath } = jest.requireActual<{ resolve: (...paths: string[]) => string }>('node:path')
const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)

const HR = 'hr' as platform.Plugin
/** Name the HR migration stores for the root department. */
const DEFAULT_NAME = 'Organization'
const PLACEMENTS: readonly Placement[] = ['desktop', 'narrow navigation']

const hrPlugin = platform.plugin(HR, {
  ids: { Head: '', PTO: 'pto', PTO2: 'pto2', Vacation: 'vacation' },
  class: { Department: '' },
  mixin: { Staff: '' },
  icon: { Department: '' }
})
const ROOT = hrPlugin.ids.Head
/** A department nested in the root and named like the default name of the root. */
const SALES = 'sales'
/** The application keeps the platform locale equal to the language of the theme. */
const LOCALE = platform.default.metadata.locale

const testPath: unknown = expect.getState().testPath
if (typeof testPath !== 'string') throw new Error('Jest did not provide the path to this test')
const components = resolvePath(testPath, '../../components')
const ui = resolvePath(components, '../../../../packages/ui/src/components')
const viewNavigator = resolvePath(components, '../../../../plugins/view-resources/src/components/navigator')

/** The shipped HR translations; other languages fall back to English as the platform does. */
const loadStrings = async (language: string): Promise<Strings> =>
  jest.requireActual<Strings>(`../../../hr-assets/lang/${language === 'de' ? 'de' : 'en'}.json`)

const department = (name: string, _id: string, parent?: string): DepartmentFixture => ({
  _id,
  name,
  parent,
  members: [],
  teamLead: null,
  managers: []
})

const device = (placement: Placement): DeviceOptions => {
  const narrow = placement === 'narrow navigation'
  return {
    isMobile: narrow,
    isPortrait: narrow,
    minWidth: narrow ? 600 : 0,
    navigator: { visible: true, direction: narrow ? 'horizontal' : 'vertical', float: narrow }
  }
}

/** Smallest store svelte accepts; the package loads `svelte/store` only as ES module. */
const store = <T> (initial: T): Store<T> => {
  let current = initial
  const subscribers = new Set<(value: T) => void>()
  return {
    subscribe: (run: (value: T) => void): (() => void) => {
      subscribers.add(run)
      run(current)
      return (): void => {
        subscribers.delete(run)
      }
    },
    update: (updater: (value: T) => T): void => {
      current = updater(current)
      for (const run of subscribers) run(current)
    }
  }
}

/** Lets pending translations reach the components. */
const settle = async (runtime: ComponentRuntime): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await runtime.tick()
}

/** What the HR components import from `@hcengineering/ui`. */
const uiModule = (services: Services, stubs: ServiceStubs): Record<string, unknown> => ({
  ActionIcon: stubs.leaf,
  Button: stubs.leaf,
  ButtonIcon: stubs.leaf,
  Icon: stubs.leaf,
  IconAdd: stubs.leaf,
  IconDown: stubs.leaf,
  IconFolderCollapsed: stubs.leaf,
  IconFolderExpanded: stubs.leaf,
  IconMoreH: stubs.leaf,
  Menu: stubs.leaf,
  Scroller: stubs.slot,
  Separator: stubs.leaf,
  areDatesEqual: (left: Date, right: Date): boolean => left.getTime() === right.getTime(),
  daysInMonth: (date: Date): number => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate(),
  day: (date: Date, offset: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset),
  getWeekDayName: (): string => '',
  isWeekend: (): boolean => false,
  resizeObserver: (): void => {},
  default: { string: { Add: platform.getEmbeddedLabel('Add'), ShowMore: platform.getEmbeddedLabel('Show more') } },
  deviceOptionsStore: store<DeviceOptions>(device(services.placement)),
  getTreeCollapsed: (): boolean => false,
  setTreeCollapsed: (): void => {},
  // Popups are recorded instead of shown; they close without running their action.
  showPopup: (
    component: unknown,
    props: PopupRequest['props'],
    _element: unknown,
    onClose?: (result: boolean) => void
  ): void => {
    services.popups.push({ component, props })
    onClose?.(false)
  },
  closeTooltip: (): void => {},
  tooltip: (): { destroy: () => void } => ({ destroy: (): void => {} })
})

/** Registers a substitute for every module the HR components import. */
const registerModules = (runtime: ComponentRuntime, services: Services, stubs: ServiceStubs): void => {
  const { client } = services
  const { leaf, slot, themeStore } = stubs
  const uiServices = uiModule(services, stubs)
  const { load } = runtime

  runtime.modules.set('@hcengineering/platform', platform)
  runtime.modules.set('@hcengineering/theme', { themeStore })
  runtime.modules.set('@hcengineering/hr', {
    default: hrPlugin,
    hrId: HR,
    tzDateCompare: (left: CalendarDay, right: CalendarDay): number =>
      left.year - right.year || left.month - right.month || left.day - right.day
  })
  runtime.modules.set('@hcengineering/core', {
    AccountRole: { Owner: 'owner' },
    getCurrentAccount: (): { role: string } => ({ role: 'user' })
  })
  runtime.modules.set('@hcengineering/contact', {
    default: {
      mixin: { Employee: 'employee' },
      string: { NumberMembers: platform.getEmbeddedLabel('Members'), Inactive: platform.getEmbeddedLabel('Inactive') }
    },
    getName: (_hierarchy: unknown, person: StaffFixture): string => person.name
  })
  runtime.modules.set('@hcengineering/presentation', {
    MessageBox: leaf,
    getClient: (): TestClient => client,
    isAdminUser: (): boolean => false
  })
  runtime.modules.set('@hcengineering/view', { default: { string: {} } })
  runtime.modules.set('@hcengineering/workbench-resources', { NavFooter: leaf, NavHeader: leaf })
  runtime.modules.set('@hcengineering/contact-resources', {
    Avatar: leaf,
    EmployeePresenter: leaf,
    UsersPopup: leaf
  })
  runtime.modules.set('@hcengineering/ui', uiServices)
  // NavItem resolves its ui imports from the package source directory.
  runtime.modules.set(resolvePath(ui, '..'), uiServices)
  runtime.modules.set(resolvePath(ui, '../plugin'), {
    default: {
      string: {
        ShowLess: platform.getEmbeddedLabel('Show less'),
        ShowMore: platform.getEmbeddedLabel('Show more')
      }
    }
  })
  // StaffPresenter reads the label of inactive persons from the package source.
  runtime.modules.set('@hcengineering/contact-resources/src/plugin', {
    default: { string: { Inactive: platform.getEmbeddedLabel('Inactive') } }
  })

  // Real components are loaded only now that each of their imports has a module.
  uiServices.Label = load(resolvePath(ui, 'Label.svelte')).default
  uiServices.NavItem = load(resolvePath(ui, 'NavItem.svelte')).default
  runtime.modules.set('@hcengineering/view-resources', {
    getActions: async (): Promise<never[]> => [],
    openDoc: (): void => {},
    showMenu: (): void => {},
    DocNavLink: slot,
    TreeElement: load(resolvePath(viewNavigator, 'TreeElement.svelte')).default
  })
  // Only reached through popups or requests, which this test never opens.
  for (const component of [
    'CreateDepartment',
    'PersonsPresenter',
    'CreateRequest',
    'RequestsPopup',
    'schedule/CreatePublicHoliday',
    'schedule/ScheduleRequest'
  ]) {
    runtime.modules.set(resolvePath(components, `${component}.svelte`), { default: leaf })
  }
}

/** The HR application: navigation, department cards, plan, department presenter and the question before a move. */
const hrView = async (rootName: string, placement: Placement): Promise<HrView> => {
  const runtime = componentRuntime()
  const { evaluate: compileFixture, load } = runtime
  const fixture = (source: string, name: string): ComponentConstructor =>
    compileFixture(source, resolvePath(components, `${name}.svelte`)).default as ComponentConstructor
  const leaf = fixture('', 'empty')
  const slot = fixture('<slot />', 'slot')
  const root = department(rootName, ROOT)
  const child = department(DEFAULT_NAME, SALES, root._id)
  const descendants = new Map<string, DepartmentFixture[]>([[root._id, [child]]])
  const departmentById = new Map<string, DepartmentFixture>([
    [root._id, root],
    [child._id, child]
  ])
  // The first person is a member of the root, the second one of the department nested in it.
  const members: StaffFixture[] = [
    { _id: 'ada', name: 'Ada', department: root._id, active: true },
    { _id: 'grace', name: 'Grace', department: child._id, active: true }
  ]
  const popups: PopupRequest[] = []
  const client: TestClient = {
    findOne: async (_class: unknown, query: { _id: string }): Promise<DepartmentFixture | undefined> =>
      departmentById.get(query._id),
    getHierarchy: (): TestHierarchy => ({
      hasMixin: (): boolean => true,
      as: (employee: StaffFixture): { department: string } => ({ department: employee.department })
    })
  }
  const themeStore = store<ThemeOptions>({ language: 'de' })
  // The application sets the platform locale together with the language of the theme.
  platform.setMetadata(LOCALE, 'de')
  registerModules(runtime, { placement, client, popups }, { leaf, slot, themeStore })

  const hrComponent = (path: string): ComponentConstructor =>
    load(resolvePath(components, path)).default as ComponentConstructor
  const { addMember } = load(resolvePath(components, '../utils.ts')) as { addMember: AddMember }
  const navigation = document.createElement('div')
  const card = document.createElement('div')
  const plan = document.createElement('div')
  const presenter = document.createElement('div')
  const month = new Date(2026, 11, 1)
  const mounted = [
    new (hrComponent('sidebar/Sidebar.svelte'))({
      target: navigation,
      props: { department: root._id, descendants, departmentById }
    }),
    new (hrComponent('DepartmentCard.svelte'))({
      target: card,
      props: { value: root, descendants, allEmployees: [], dragOver: undefined, dragPerson: undefined }
    }),
    new (hrComponent('schedule/MonthView.svelte'))({
      target: plan,
      props: {
        currentDate: month,
        startDate: month,
        endDate: new Date(2026, 11, 31),
        departmentStaff: members,
        department: root._id,
        departmentById,
        employeeRequests: new Map(),
        editableList: [],
        staffDepartmentMap: new Map(),
        holidays: [],
        holidaysMap: new Map()
      }
    }),
    new (hrComponent('DepartmentPresenter.svelte'))({ target: presenter, props: { value: root } }),
    new (hrComponent('DepartmentPresenter.svelte'))({ target: presenter, props: { value: child } })
  ]
  const texts = (parent: HTMLElement, selector: string): string[] =>
    Array.from(parent.querySelectorAll(selector)).map((element): string => element.textContent?.trim() ?? '')

  await settle(runtime)
  return {
    treeNames: (): string[] => texts(navigation, '.hulyNavItem-label'),
    cardNames: (): string[] => texts(card, '.fs-title'),
    planTitle: (): string => plan.querySelector('.timeline-resource-header__title')?.textContent?.trim() ?? '',
    memberDepartments: (): string[] => texts(plan, '.member-department'),
    presenterNames: (): string[] => texts(presenter, 'span'),
    moveQuestion: async (employee: string, target: string): Promise<Record<string, string>> => {
      const person = members.find((it) => it._id === employee)
      const targetDepartment = departmentById.get(target)
      if (person === undefined || targetDepartment === undefined) {
        throw new Error(`Unknown person ${employee} or department ${target}`)
      }
      popups.length = 0
      await addMember(client, person, targetDepartment)
      const question: Record<string, string> | undefined = popups.length === 1 ? popups[0].props.params : undefined
      if (question === undefined) throw new Error('The move was not asked for')
      return question
    },
    floating: (): boolean => navigation.querySelector('.antiPanel-navigator')?.classList.contains('fly') ?? false,
    switchLanguage: async (language: string): Promise<void> => {
      themeStore.update((theme): ThemeOptions => ({ ...theme, language }))
      platform.setMetadata(LOCALE, language)
      await settle(runtime)
    },
    destroy: (): void => {
      for (const view of mounted.reverse()) view.$destroy()
    }
  }
}

jest.setTimeout(30000)

beforeAll((): void => {
  platform.addStringsLoader(HR, loadStrings)
})

it.each(PLACEMENTS)(
  'names the unchanged root by language in the tree and on the card (%s)',
  async (placement: Placement): Promise<void> => {
    const view = await hrView(DEFAULT_NAME, placement)
    try {
      expect(view.treeNames()).toEqual(['Organisation', 'Organization'])
      expect(view.cardNames()).toEqual(['Organisation', 'Organization'])

      await view.switchLanguage('en')
      expect(view.treeNames()).toEqual(['Organization', 'Organization'])
      expect(view.cardNames()).toEqual(['Organization', 'Organization'])

      await view.switchLanguage('de')
      expect(view.treeNames()).toEqual(['Organisation', 'Organization'])
      expect(view.cardNames()).toEqual(['Organisation', 'Organization'])

      expect(view.floating()).toBe(placement === 'narrow navigation')
    } finally {
      view.destroy()
    }
  }
)

it('names the unchanged root by language in the title of the plan view', async (): Promise<void> => {
  const view = await hrView(DEFAULT_NAME, 'desktop')
  try {
    expect(view.planTitle()).toBe('Organisation')

    await view.switchLanguage('en')
    expect(view.planTitle()).toBe('Organization')

    await view.switchLanguage('de')
    expect(view.planTitle()).toBe('Organisation')
  } finally {
    view.destroy()
  }
})

it('names the unchanged root by language below the members of the plan view', async (): Promise<void> => {
  const view = await hrView(DEFAULT_NAME, 'desktop')
  try {
    // A member of the root names it like the title; the member of the department named like the default keeps its name.
    expect(view.memberDepartments()).toEqual(['Organisation', 'Organization'])

    await view.switchLanguage('en')
    expect(view.memberDepartments()).toEqual(['Organization', 'Organization'])

    await view.switchLanguage('de')
    expect(view.memberDepartments()).toEqual(['Organisation', 'Organization'])
  } finally {
    view.destroy()
  }
})

it('names the unchanged root by language in the department presenter', async (): Promise<void> => {
  const view = await hrView(DEFAULT_NAME, 'desktop')
  try {
    expect(view.presenterNames()).toEqual(['Organisation', 'Organization'])

    await view.switchLanguage('en')
    expect(view.presenterNames()).toEqual(['Organization', 'Organization'])

    await view.switchLanguage('de')
    expect(view.presenterNames()).toEqual(['Organisation', 'Organization'])
  } finally {
    view.destroy()
  }
})

it('names the unchanged root by language in the question asked before moving a person', async (): Promise<void> => {
  const view = await hrView(DEFAULT_NAME, 'desktop')
  try {
    // From the department named like the default to the root, then back.
    expect(await view.moveQuestion('grace', ROOT)).toEqual({ current: 'Organization', department: 'Organisation' })
    expect(await view.moveQuestion('ada', SALES)).toEqual({ current: 'Organisation', department: 'Organization' })

    await view.switchLanguage('en')
    expect(await view.moveQuestion('grace', ROOT)).toEqual({ current: 'Organization', department: 'Organization' })
  } finally {
    view.destroy()
  }
})

it.each(PLACEMENTS)(
  'shows a renamed root and a department named like the default as stored (%s)',
  async (placement: Placement): Promise<void> => {
    const view = await hrView('Custom department', placement)
    try {
      expect(view.treeNames()).toEqual(['Custom department', 'Organization'])
      expect(view.cardNames()).toEqual(['Custom department', 'Organization'])
      expect(view.planTitle()).toBe('Custom department')
      expect(view.memberDepartments()).toEqual(['Custom department', 'Organization'])
      expect(view.presenterNames()).toEqual(['Custom department', 'Organization'])
      // The person comes from the department named like the default.
      expect(await view.moveQuestion('grace', ROOT)).toEqual({
        current: 'Organization',
        department: 'Custom department'
      })

      await view.switchLanguage('en')
      expect(view.treeNames()).toEqual(['Custom department', 'Organization'])
      expect(view.cardNames()).toEqual(['Custom department', 'Organization'])
      expect(view.presenterNames()).toEqual(['Custom department', 'Organization'])
      expect(await view.moveQuestion('ada', SALES)).toEqual({
        current: 'Custom department',
        department: 'Organization'
      })
    } finally {
      view.destroy()
    }
  }
)
