// SPDX-License-Identifier: EPL-2.0

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Class, Doc, Hierarchy, PersonId, Ref, Status } from '@hcengineering/core'
import type { Person } from '@hcengineering/contact'
import hr from '@hcengineering/hr'
import task from '@hcengineering/task'
import tracker, { type Issue, type IssueStatus, type Project } from '@hcengineering/tracker'
import type * as UIApi from '@hcengineering/ui'
import type {
  WorkloadCalendar,
  WorkloadHours,
  WorkloadIssue,
  WorkloadOptions,
  WorkloadResult,
  WorkloadWeek
} from '../workload/calc'
import {
  FakeServer,
  modelStatus,
  type FakeAccount,
  type FakeIssue,
  type FakeProject,
  type FakeStatus
} from './workload-server'

/**
 * The team planner and its workload view with the real components, the real data store and the real calculation.
 * The queries go to a {@link FakeServer}. Popup creation and update routing use the real UI stores, with a test
 * renderer, controls and presenters. The stand-in for `Label` reads the text from the plugins' language files.
 *
 * A part that does not exist mounts as `undefined` and reads as `undefined`, so that a test fails at its own
 * assertion and not while it is set up.
 */

/** Wednesday of week 49 of 2026 (30 November to 6 December). */
export const NOW = Date.UTC(2026, 11, 2, 12)

/** A store as Svelte defines the contract, for the stores of the UI package the components read. */
interface Store<T> {
  subscribe: (run: (value: T) => void) => () => void
}

/** A store a component can write to, as the ones of the UI package. */
interface Writable<T> extends Store<T> {
  set: (value: T) => void
  update: (write: (current: T) => T) => void
}

interface StatusStoreValue {
  byId: Map<Ref<Status>, Status>
  array: Status[]
}

function statusValue (statuses: FakeStatus[]): StatusStoreValue {
  const array = statuses as unknown as Status[]
  return { array, byId: new Map(array.map((status) => [status._id, status])) }
}

function projectValue (server: FakeServer, viewer: FakeAccount): Map<Ref<Project>, Project> {
  return new Map(
    server.projects
      .filter(
        (project) =>
          !project.archived &&
          (project._class === tracker.class.Project || project._class === DERIVED_PROJECT) &&
          server.mayRead(viewer, project as unknown as Doc)
      )
      .map((project) => [project._id, project as unknown as Project])
  )
}

function writable<T> (initial: T): Writable<T> {
  let value = initial
  const readers = new Set<(next: T) => void>()
  const set = (next: T): void => {
    value = next
    for (const run of readers) run(next)
  }
  return {
    subscribe: (run) => {
      readers.add(run)
      run(value)
      return () => {
        readers.delete(run)
      }
    },
    set,
    update: (write): void => {
      set(write(value))
    }
  }
}

/** The clock of the view. */
const clock = writable(NOW)

/** Monday to Friday with 8 hours and without holidays. */
const CALENDAR: WorkloadCalendar = { weekdayMask: 0b0011111, hoursPerDay: 8, holidays: [] }
const STATUSES: ReadonlyMap<Ref<IssueStatus>, Pick<Status, 'category'>> = new Map()

export type Language = 'en' | 'de'

export interface Mounted {
  target: HTMLElement
  $set: (props: Record<string, unknown>) => void
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => {
  $destroy: () => void
  $set: (props: Record<string, unknown>) => void
}

export interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface HrefModule {
  getHref: (
    hierarchy: Hierarchy,
    object: Doc,
    props: Record<string, unknown>,
    component: UIApi.AnyComponent,
    query?: Record<string, string>
  ) => Promise<string>
}

interface PresentationModule {
  getClient: () => { getHierarchy: () => Hierarchy }
}

/** What the view asked the popup layer to show. Its `props` are the ones the popup has now: an update changes them. */
export interface ShownPopup {
  component: unknown
  props: Record<string, unknown>
  /** The cell the list belongs to. */
  anchor: HTMLElement | undefined
  onClose: ((result: unknown) => void) | undefined
}

/** A row of the grid as text: the person, and per week the hours and the level. */
export interface RowText {
  person: string
  hours: string[]
  levels: string[]
}

/** A line of the list as text. */
export interface LineText {
  identifier: string
  title: string
  /** Where the title links to; empty without a link. */
  href: string
  hours: string
}

/** The lines of a list as text, with the sum of its cell. */
export interface ListText {
  lines: LineText[]
  sum: string
}

/** The calculation as the tests use it. */
export interface Calculator {
  calculateWorkload: (
    issues: readonly WorkloadIssue[],
    calendar: WorkloadCalendar,
    options: WorkloadOptions
  ) => WorkloadResult
}

/** A line of the list as the view model gives it. */
export interface Entry {
  issue: Ref<Issue>
  hours: number
  doc?: { identifier: string, title: string }
}

/** What the view model of the workload gives the components. */
export interface ViewModel {
  workloadList: (cell: WorkloadHours, issues: readonly Issue[]) => Entry[]
  /** The locale is the one of the device when missing. */
  formatWorkloadHours: (hours: number, locale?: string) => string
  formatWorkloadDay: (time: number, today: Date, locale?: string) => string
  workloadWeekRange: (week: WorkloadWeek, today: Date, locale?: string) => string
  /** The week of a day in whole weeks from the week of another day. */
  workloadWeekOffset: (today: Date, day: Date) => number
  /** Hours to show on the lines of a list, so that they add up to the rounded sum. */
  workloadLineHours: (shares: readonly number[], total: number) => number[]
}

export interface WorkloadHarness {
  /** Mounts the team planner. `undefined` while its file does not exist. */
  mountTeam: () => Mounted | undefined
  /** Mounts the workload view for a project at a date. `undefined` while the view does not exist. */
  mountView: (space?: Ref<Project>, currentDate?: Date) => Mounted | undefined
  /** Mounts a component of the workload view by its file name. `undefined` while it does not exist. */
  mountPart: (file: string, props: Record<string, unknown>) => Mounted | undefined
  /** Mounts a cell that reports the element it opens the list with. `undefined` while the cell does not exist. */
  mountOpenedCell: (props: Record<string, unknown>) => Mounted | undefined
  /** Mounts the component the view asked to show as a popup. `undefined` when nothing was asked for. */
  mountPopup: (index?: number) => Mounted | undefined
  /** Adds an unrelated tooltip to the real modal store. */
  showUnrelatedTooltip: () => void
  modalTypes: () => Array<'tooltip' | 'popup' | undefined>
  /** The calculation of `src/workload/calc.ts`. */
  calc: () => Calculator | undefined
  /** The view model of `src/workload/view.ts`. `undefined` while it does not exist. */
  viewModel: () => ViewModel | undefined
  /** The shared href helper beside DocNavLink, when it exists. */
  docHref: (
    object: Doc,
    props: Record<string, unknown>,
    component: UIApi.AnyComponent,
    query?: Record<string, string>
  ) => Promise<string> | undefined
  /** The instant the synthetic stock is laid out for: its week is the first week with hours. */
  now: number
  /** The issues of the synthetic stock. */
  issues: Issue[]
  /** The issues of the stock the server delivers to the viewer, by its read rule. */
  delivered: Issue[]
  /** The weeks the calculation shows from an instant, as the grid labels its columns. */
  weekLabels: (now: number) => string[] | undefined
  server: FakeServer
  viewer: FakeAccount
  popups: ShownPopup[]
  /** What the view asked the popup layer to show, by index. */
  popup: (index: number) => ShownPopup | undefined
  /** How often the view ended a popup it had asked for. */
  closedPopups: () => number
  /** Chooses a project in the navigator of the team planner. */
  selectProject: (id: Ref<Project>) => void
  /** Updates the shared status store the view reads. */
  setStatuses: (statuses: FakeStatus[]) => void
  /** Refreshes the shared active-project store from the fake server. */
  refreshProjects: () => void
  /** Number of the two shared-store subscriptions that are still active. */
  storeSubscriptions: () => number
  /** Holds a project lookup until the returned release function is called. */
  holdProject: (id: Ref<Project>) => () => void
  /** The modes the team planner offers, with their labels. */
  modes: (team: Mounted | undefined) => Array<[string, string]> | undefined
  /** Chooses a mode of the team planner. */
  selectMode: (team: Mounted | undefined, mode: string) => void
  /** Clicks the first element a selector matches, as a pointer does. */
  click: (mounted: Mounted | undefined, selector: string) => void
  /** The first element a selector matches. */
  element: (mounted: Mounted | undefined, selector: string) => HTMLElement | undefined
  /** The grid rows of a mounted view. */
  rows: (view: Mounted | undefined) => RowText[] | undefined
  /** The weeks of the columns of a mounted view. */
  weeks: (view: Mounted | undefined) => string[] | undefined
  /** The cell of a person and a week of a mounted view, by the index of the week. */
  cell: (view: Mounted | undefined, person: string, week: number) => HTMLElement | undefined
  /** The hours a cell shows, with a point as decimal mark whatever the locale of the machine. */
  hours: (cell: HTMLElement | undefined) => string | undefined
  /** Texts of the elements a selector matches, in document order. */
  texts: (mounted: Mounted | undefined, selector: string) => string[] | undefined
  /** The lines and the sum of a mounted list. */
  lines: (list: Mounted | undefined) => ListText | undefined
  /** The element a mounted cell reported when it was activated. */
  opened: () => unknown
  /** Lets the server answer everything that was asked and the components render it. */
  settle: () => Promise<void>
  /** Sets the clock of the view, as its tick does every few seconds. */
  tick: (now: number) => void
  /** Ends every mounted component. */
  destroy: () => void
}

const ROOT = resolve(__dirname, '../../../..')
const SRC = resolve(ROOT, 'plugins/time-resources/src')
const TEAM = resolve(SRC, 'components/team')
const WORKLOAD = resolve(TEAM, 'workload')
const STUBS = resolve(__dirname, 'workload-stubs')
const UI = resolve(ROOT, 'packages/ui/src')
const PRESENTATION = resolve(ROOT, 'packages/presentation/src')
const VIEW_RESOURCES = resolve(ROOT, 'plugins/view-resources/src')
const UI_TEST_HELPER = resolve(UI, '__test__/svelte-component')
const SVELTE_RUNTIME = resolve(dirname(require.resolve('svelte/package.json')), 'src/runtime/index.js')

export const PROJECT = 'project-1' as Ref<Project>
export const OTHER_PROJECT = 'project-2' as Ref<Project>
export const DERIVED_PROJECT = 'derived-project' as Ref<Class<Project>>
export const PERSON_A = 'person-a' as Ref<Person>
export const PERSON_B = 'person-b' as Ref<Person>
export const OPEN = 'open' as Ref<IssueStatus>
export const DONE = 'done' as Ref<IssueStatus>

/** Where the language files of the plugins lie, from the root of the repository. */
const LANG_FOLDERS: Record<string, string> = {
  time: 'plugins/time-assets/lang',
  'time-resources': 'plugins/time-assets/lang',
  ui: 'packages/ui/lang',
  contact: 'plugins/contact-assets/lang'
}

const strings = new Map<string, Record<string, string>>()

/** The text of a string id in a language, as the language files have it. */
function text (language: Language, id: unknown, params: Record<string, unknown>): string {
  if (typeof id !== 'string') return String(id)
  const [plugin, kind, key] = id.split(':')
  const folder = plugin === undefined ? undefined : LANG_FOLDERS[plugin]
  if (folder === undefined || kind !== 'string' || key === undefined) return id
  const file = resolve(ROOT, folder, `${language}.json`)
  let known = strings.get(file)
  if (known === undefined) {
    known = (JSON.parse(readFileSync(file, 'utf8')) as { string: Record<string, string> }).string
    strings.set(file, known)
  }
  const template = known[key]
  if (template === undefined) throw new Error(`No ${language} text for ${id}`)
  return Object.entries(params).reduce((value, [name, param]) => value.split(`{${name}}`).join(String(param)), template)
}

/**
 * The synthetic stock of the server: two persons, hours in two weeks, a closed issue, work without a person, and
 * an issue the viewer may not read. Nobody in it has a name. The days lie relative to the Monday of the week of
 * `now`: the calculation counts by weeks, so the hours are the same whatever day of the week `now` is.
 */
function stock (now: number): Issue[] {
  const monday = new Date(now)
  monday.setHours(0, 0, 0, 0)
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  // A date without a time, as the date picker stores it: the calendar day at 12:00 UTC.
  const day = (daysAfterMonday: number): number =>
    Date.UTC(monday.getFullYear(), monday.getMonth(), monday.getDate() + daysAfterMonday, 12)
  let count = 0
  const issue = (name: string, fields: Partial<Issue>): Issue => {
    count += 1
    return {
      _id: `issue-${name}`,
      _class: tracker.class.Issue,
      space: PROJECT,
      modifiedOn: 0,
      modifiedBy: 'author' as PersonId,
      identifier: `SYN-${count}`,
      title: `Synthetic issue ${name.toUpperCase()}`,
      status: OPEN,
      estimation: 0,
      reportedTime: 0,
      startDate: null,
      dueDate: null,
      parents: [],
      ...fields
    } as unknown as Issue
  }
  return [
    // Friday of the current week, Friday of the next, and Friday of the week after.
    issue('a1', { assignee: PERSON_A, estimation: 12, dueDate: day(4) }),
    issue('a2', { assignee: PERSON_A, estimation: 40, dueDate: day(11) }),
    // Closed, although 30 hours are left to do: it brings none.
    issue('a3', { assignee: PERSON_A, estimation: 30, status: DONE, dueDate: day(4) }),
    issue('a4', { assignee: PERSON_A, estimation: 6, dueDate: day(18) }),
    issue('b1', { assignee: PERSON_B, estimation: 41, dueDate: day(4) }),
    // From the Tuesday to the Friday of the week after: four and five working days.
    issue('b2', { assignee: PERSON_B, estimation: 8, startDate: day(1), dueDate: day(11) }),
    // Without a person: it is in no row.
    issue('n1', { assignee: null, estimation: 5, dueDate: day(4) }),
    // In a project the viewer is no member of: the server does not deliver it.
    issue('x1', { space: OTHER_PROJECT, assignee: PERSON_B, estimation: 50, dueDate: day(4) })
  ]
}

function account (name: string): FakeAccount {
  return {
    uuid: `${name}-account` as FakeAccount['uuid'],
    person: name as Ref<Person>
  }
}

function project (_id: Ref<Project>, members: FakeAccount[]): FakeProject {
  return {
    _id,
    _class: tracker.class.Project,
    space: _id,
    name: String(_id),
    archived: false,
    members: members.map((it) => it.uuid)
  }
}

interface HarnessPopup extends ShownPopup {
  entry: UIApi.CompAndProps
  handle: UIApi.PopupResult
}

interface State {
  server: FakeServer
  viewer: FakeAccount
  hrModel: boolean
  language: Language
  projectHolds: Map<Ref<Project>, Promise<void>>
  statuses: Writable<StatusStoreValue>
  projects: Writable<Map<Ref<Project>, Project>>
  storeSubscriptions: number
  popups: HarnessPopup[]
  closed: number
  mounted: Mounted[]
  selectProject: (id: string) => void
  opened: unknown
}

let active: State
let shared: ComponentRuntime | undefined

const FIXTURES: Record<string, string> = {
  // Shows the text of the string id, as the Label of the UI package does with the loaded strings.
  Label: `<script>
    import { text } from 'workload-harness'
    export let label = ''
    export let params = {}
    $: value = text(label, params)
  </script>
  <span class="label-text">{value}</span>`,
  Header: '<header class="header"><slot /><slot name="actions" /></header>',
  ButtonIcon: `<script>
    export let dataId, tooltip, icon, kind, size, disabled = false
  </script>
  <button type="button" class="button-icon" data-id={dataId} {disabled} title={tooltip?.label} on:click />`,
  ButtonBase: `<script>
    import { text } from 'workload-harness'
    export let dataId, tooltip, icon, kind, size, type, label = '', title, disabled = false, inheritFont, hasMenu
  </script>
  <button type="button" class="button-base" data-id={dataId} {disabled} title={tooltip?.label} on:click>{text(label, {})}</button>`,
  Loading: '<div class="loading" data-id="workload-loading"></div>',
  IconInfo: `<script>
    export let size
    export let fill = 'currentColor'
  </script>
  <svg data-id="icon-info" class="svg-{size}" {fill} />`,
  // The modes as buttons, as the selector offers them.
  ModeSelector: `<script>
    import { text } from 'workload-harness'
    export let kind, props
  </script>
  <div class="mode-selector">
    {#each props.config as [mode, label, params] (mode)}
      <button type="button" class="mode" class:selected={props.mode === mode} data-mode={mode} aria-pressed={props.mode === mode} on:click={() => props.onChange(mode)}>{text(label, params)}</button>
    {/each}
  </div>`,
  Separator: '<script>export let name, float, index, color, separatorSize, short</script><div class="separator" />',
  Breadcrumbs: '<script>export let items, currentOnly</script><nav class="breadcrumbs" />',
  TeamNavigator: `<script>
    import { select } from 'workload-harness'
    export let selected
    select((id) => { selected = id })
  </script>
  <nav class="navigator" />`,
  Agenda: '<script>export let space, currentDate</script><div class="agenda-view" data-id="agenda-view" />',
  Calendar: '<script>export let space, currentDate</script><div class="calendar-view" data-id="calendar-view" />',
  // Names the person by its id; the presenter itself is outside the view.
  PersonPresenter: `<script>
    export let value, shouldShowAvatar = true, maxWidth = ''
  </script>
  <span class="person" data-person={value} style:max-width={maxWidth} />`,
  // A cell that tells the harness which element was activated.
  OpenedCell: `<script>
    import { report } from 'workload-harness'
    import WorkloadCell from './WorkloadCell.svelte'
    export let hours, level
  </script>
  <WorkloadCell {hours} {level} on:open={(event) => report(event.detail)} />`
}

function fixture (instance: ComponentRuntime, name: string): unknown {
  return instance.evaluate(FIXTURES[name] ?? '', resolve(STUBS, `${name}.svelte`)).default
}

function actual<T extends object> (id: string): T {
  return jest.requireActual<T>(id)
}

function sharedStore<T> (store: (state: State) => Writable<T>): Store<T> {
  return {
    subscribe: (run) => {
      const state = active
      state.storeSubscriptions += 1
      const unsubscribe = store(state).subscribe(run)
      return () => {
        unsubscribe()
        state.storeSubscriptions -= 1
      }
    }
  }
}

/** One runtime for all harnesses of a test file: its modules read the harness that is active. */
function runtime (): ComponentRuntime {
  if (shared !== undefined) return shared
  const { componentRuntime } = actual<{ componentRuntime: () => ComponentRuntime }>(UI_TEST_HELPER)
  const result = componentRuntime()
  result.modules.set('workload-harness', {
    text: (id: unknown, params: Record<string, unknown>): string => text(active.language, id, params),
    select: (choose: (id: string) => void): void => {
      active.selectProject = choose
    },
    report: (value: unknown): void => {
      active.opened = value
    }
  })
  result.modules.set('@hcengineering/platform', actual<Record<string, unknown>>('@hcengineering/platform'))
  result.modules.set('@hcengineering/core', actual<Record<string, unknown>>('@hcengineering/core'))
  result.modules.set('@hcengineering/gantt', actual<Record<string, unknown>>('@hcengineering/gantt'))
  // The modules as Node loads them: the plugin is their default export.
  for (const id of ['@hcengineering/task', '@hcengineering/tracker', '@hcengineering/hr']) {
    result.modules.set(id, actual<Record<string, unknown>>(id))
  }
  // The two helpers the calendar takes from the tracker, without the components of its package.
  result.modules.set('@hcengineering/tracker-resources', {
    ...actual<Record<string, unknown>>(resolve(ROOT, 'plugins/tracker-resources/src/components/gantt/lib/hr-holidays')),
    activeProjects: sharedStore((state) => state.projects)
  })
  result.modules.set('@hcengineering/time', {
    timeId: 'time',
    default: {
      string: { Agenda: 'time:string:Agenda', Calendar: 'time:string:Calendar', Team: 'time:string:Team' },
      icon: { Team: 'time:icon:Team' }
    },
    TimeEvents: { TeamOpenTab: 'time:events:TeamOpenTab' }
  })
  result.modules.set('@hcengineering/contact', { default: { string: { Persons: 'contact:string:Persons' } } })
  result.modules.set('@hcengineering/contact-resources', { PersonPresenter: fixture(result, 'PersonPresenter') })
  result.modules.set(resolve(VIEW_RESOURCES, 'plugin'), {
    default: { component: { EditDoc: 'view:component:EditDoc' }, mixin: { ObjectPanel: 'view:mixin:ObjectPanel' } }
  })
  const viewUtils = {
    getObjectLinkFragment: async (_hierarchy: unknown, object: Doc) => ({ path: [], fragment: object._id }),
    restrictionStore: writable({
      readonly: false,
      disableComments: false,
      disableNavigation: false,
      disableActions: false
    })
  }
  result.modules.set(resolve(VIEW_RESOURCES, 'utils'), viewUtils)
  result.modules.set('@hcengineering/view', {
    default: {
      component: { EditDoc: 'view:component:EditDoc' },
      ids: { IconWithEmoji: 'view:ids:IconWithEmoji' },
      mixin: { ObjectPanel: 'view:mixin:ObjectPanel' }
    }
  })
  result.modules.set('@hcengineering/analytics', { Analytics: { handleEvent: () => {} } })
  const { showPopup, getPopupPositionElement } = result.load(resolve(UI, 'popups.ts')) as Pick<
    typeof UIApi,
    'showPopup' | 'getPopupPositionElement'
  >
  result.modules.set('@hcengineering/ui', {
    default: { string: { HoursShort: 'ui:string:HoursShort' } },
    Label: fixture(result, 'Label'),
    Header: fixture(result, 'Header'),
    ButtonIcon: fixture(result, 'ButtonIcon'),
    ButtonBase: fixture(result, 'ButtonBase'),
    Loading: fixture(result, 'Loading'),
    IconInfo: fixture(result, 'IconInfo'),
    ModeSelector: fixture(result, 'ModeSelector'),
    Separator: fixture(result, 'Separator'),
    Breadcrumbs: fixture(result, 'Breadcrumbs'),
    IconChevronLeft: 'chevron-left',
    IconChevronRight: 'chevron-right',
    // A test mounts the entry the real popup layer registered.
    showPopup: (
      component: UIApi.CompAndProps['is'],
      props: Record<string, unknown>,
      anchor?: ReturnType<typeof getPopupPositionElement> & { element?: HTMLElement },
      onClose?: (result: unknown) => void
    ): UIApi.PopupResult => {
      const state = active
      const handle = showPopup(component, props, anchor, onClose)
      const entry = modals(result).find(
        (modal): modal is UIApi.CompAndProps => modal.type === 'popup' && modal.id === handle.id
      )
      if (entry === undefined) throw new Error('Popup was not registered')
      state.popups.push({ component, props, anchor: anchor?.element, onClose, entry, handle })
      return {
        ...handle,
        close: () => {
          state.closed += 1
          handle.close()
        }
      }
    },
    getPopupPositionElement: (element?: HTMLElement) => {
      const alignment = getPopupPositionElement(element)
      return typeof alignment === 'object' && alignment !== null ? { ...alignment, element } : alignment
    },
    getPanelURI: (_component: unknown, id: string) => id,
    locationToUrl: (location: { fragment?: string }) => `#${location.fragment ?? ''}`,
    defineSeparators: () => {},
    deviceOptionsStore: writable({ navigator: { visible: true, float: false } }),
    themeStore: writable({ dark: false, language: 'en' }),
    getPlatformColorDef: () => ({ icon: '#000000' }),
    getPlatformColorForTextDef: () => ({ icon: '#000000' }),
    ticker: clock
  })
  result.modules.set('@hcengineering/presentation', {
    default: { metadata: { FrontUrl: 'presentation:metadata:FrontUrl' } },
    IconWithEmoji: 'presentation:component:IconWithEmoji',
    MessageBox: 'presentation:component:MessageBox',
    NavLink: component(result.load(resolve(PRESENTATION, 'components/NavLink.svelte'))),
    metadata: { FrontUrl: 'presentation:metadata:FrontUrl' },
    getClient: () => ({
      getHierarchy: () => ({
        hasClass: (_class: Ref<Doc>) =>
          _class === tracker.class.Issue || (active.hrModel && _class === hr.class.PublicHoliday),
        isDerived: (_class: Ref<Class<Doc>>, base: Ref<Class<Doc>>) =>
          base === tracker.class.Project && (_class === tracker.class.Project || _class === DERIVED_PROJECT),
        classHierarchyMixin: () => undefined
      }),
      findOne: async (_class: Ref<Class<Doc>>, query: { _id?: Ref<Project> }) => {
        const id = query._id
        const found = active.server.projects.find((project) => project._id === id)
        if (id !== undefined) await active.projectHolds.get(id)
        return found
      }
    }),
    // Every Live Query is a client of the fake server and ends with its component.
    createQuery: () => {
      const client = active.server.client(active.viewer)
      const { onDestroy } = result.load(SVELTE_RUNTIME) as { onDestroy: (callback: () => void) => void }
      onDestroy(client.unsubscribe)
      return client
    }
  })
  // The team planner shows its other views and its navigator as empty stand-ins.
  result.modules.set(resolve(TEAM, 'TeamNavigator.svelte'), { default: fixture(result, 'TeamNavigator') })
  result.modules.set(resolve(TEAM, 'agenda/Agenda.svelte'), { default: fixture(result, 'Agenda') })
  result.modules.set(resolve(TEAM, 'calendar/Calendar.svelte'), { default: fixture(result, 'Calendar') })
  result.modules.set(resolve(TEAM, '../../utils'), { teamSeparators: [] })
  result.modules.set('@hcengineering/view-resources', {
    ...result.load(resolve(VIEW_RESOURCES, 'components/DocNavLinkHref.ts')),
    ...viewUtils,
    statusStore: sharedStore((state) => state.statuses),
    DocNavLink: component(result.load(resolve(VIEW_RESOURCES, 'components/DocNavLink.svelte')))
  })
  shared = result
  return result
}

function modals (runtime: ComponentRuntime): Array<UIApi.LabelAndProps | UIApi.CompAndProps> {
  const { modalStore } = runtime.load(resolve(UI, 'modals.ts')) as Pick<typeof UIApi, 'modalStore'>
  let entries: Array<UIApi.LabelAndProps | UIApi.CompAndProps> = []
  modalStore.subscribe((value) => {
    entries = value
  })()
  return entries
}

const component = (module: Record<string, unknown> | undefined): ComponentConstructor | undefined =>
  module === undefined ? undefined : (module.default as ComponentConstructor)

/** Reads a file of the plugin; `undefined` while it does not exist. */
function load (file: string): Record<string, unknown> | undefined {
  const path = resolve(SRC, file)
  const name = /\.(svelte|ts)$/.test(path) ? path : `${path}.ts`
  return existsSync(name) ? runtime().load(name) : undefined
}

/** Reads a module of `src/workload` as the tests use it; `undefined` while it does not exist. */
function moduleOf<T> (file: string): T | undefined {
  return load(`workload/${file}`) as T | undefined
}

function elementOf (mounted: Mounted | undefined, selector: string): HTMLElement | undefined {
  return mounted?.target.querySelector<HTMLElement>(selector) ?? undefined
}

const trimmed = (element: Element | null | undefined): string => element?.textContent?.trim() ?? ''

/** Hours as text with a point as decimal mark, whatever the locale of the machine writes. */
const hoursOf = (element: HTMLElement | undefined): string | undefined =>
  element === undefined ? undefined : trimmed(element.querySelector('[data-id="workload-hours"]')).replace(',', '.')

const textsIn = (target: HTMLElement, selector: string): string[] =>
  Array.from(target.querySelectorAll(selector), trimmed)

function rowOf (view: Mounted | undefined, person: string): HTMLElement | undefined {
  return elementOf(view, `[data-id="workload-row"][data-person="${person}"]`)
}

function cellsOf (row: HTMLElement | undefined): HTMLElement[] {
  return row === undefined ? [] : Array.from(row.querySelectorAll<HTMLElement>('[data-id="workload-cell"]'))
}

function mount (constructor: ComponentConstructor | undefined, props: Record<string, unknown>): Mounted | undefined {
  if (constructor === undefined) return undefined
  const target = document.createElement('div')
  document.body.appendChild(target)
  const instance = new constructor({ target, props })
  let ended = false
  const handle: Mounted = {
    target,
    $set: (next): void => {
      instance.$set(next)
    },
    // A test may end a component itself before the harness ends the rest.
    $destroy: () => {
      if (ended) return
      ended = true
      instance.$destroy()
      target.remove()
    }
  }
  active.mounted.push(handle)
  return handle
}

/**
 * Builds a harness with the synthetic stock on the server and the viewer as a member of {@link PROJECT}. The
 * stock is laid out for `now`, {@link NOW} when missing.
 */
export function createHarness (options: { language?: Language, hrModel?: boolean, now?: number } = {}): WorkloadHarness {
  const viewer = account('viewer')
  const now = options.now ?? NOW
  const state: State = {
    server: new FakeServer(),
    viewer,
    hrModel: options.hrModel ?? true,
    language: options.language ?? 'en',
    projectHolds: new Map(),
    statuses: writable<StatusStoreValue>({ byId: new Map(), array: [] }),
    projects: writable<Map<Ref<Project>, Project>>(new Map()),
    storeSubscriptions: 0,
    popups: [],
    closed: 0,
    mounted: [],
    selectProject: () => {},
    opened: undefined
  }
  const issues = stock(now)
  const chosen = project(PROJECT, [viewer])
  state.server.projects.push(chosen, project(OTHER_PROJECT, []))
  state.server.statuses.push(modelStatus(OPEN, task.statusCategory.Active), modelStatus(DONE, task.statusCategory.Won))
  state.statuses.set(statusValue(state.server.statuses))
  state.projects.set(projectValue(state.server, viewer))
  state.server.issues.push(...(issues as unknown as FakeIssue[]))
  active = state
  clock.set(NOW)
  return {
    mountTeam: () => mount(component(load('components/team/Team.svelte')), {}),
    mountView: (space = PROJECT, currentDate = new Date(NOW)) =>
      mount(component(load('components/team/workload/Workload.svelte')), { space, currentDate }),
    mountPart: (file, props) => mount(component(load(`components/team/workload/${file}`)), props),
    mountOpenedCell: (props) => {
      if (!existsSync(resolve(WORKLOAD, 'WorkloadCell.svelte'))) return undefined
      const wrapper = runtime().evaluate(FIXTURES.OpenedCell ?? '', resolve(WORKLOAD, 'opened-cell.svelte'))
      return mount(wrapper.default as ComponentConstructor, props)
    },
    mountPopup: (index = 0) => {
      const popup = state.popups[index]
      if (popup === undefined) return undefined
      const mounted = mount(popup.component as ComponentConstructor, popup.props)
      if (mounted !== undefined) {
        popup.entry.update = (props) => {
          Object.assign(popup.props, props)
          mounted.$set(props)
        }
      }
      return mounted
    },
    showUnrelatedTooltip: () => {
      const { showTooltip } = runtime().load(resolve(UI, 'tooltips.ts')) as Pick<typeof UIApi, 'showTooltip'>
      showTooltip(undefined, document.createElement('button'))
    },
    modalTypes: () => modals(runtime()).map(({ type }) => type),
    calc: () => moduleOf<Calculator>('calc.ts'),
    viewModel: () => moduleOf<ViewModel>('view.ts'),
    docHref: (object, props, component, query) => {
      const filename = resolve(VIEW_RESOURCES, 'components/DocNavLinkHref.ts')
      if (!existsSync(filename)) return undefined
      const helper = runtime().load(filename) as unknown as HrefModule
      const presentation = runtime().modules.get('@hcengineering/presentation') as PresentationModule
      return helper.getHref(presentation.getClient().getHierarchy(), object, props, component, query)
    },
    now,
    issues,
    delivered: issues.filter((it) => state.server.mayRead(viewer, it as unknown as Doc)),
    weekLabels: (from) =>
      moduleOf<Calculator>('calc.ts')
        ?.calculateWorkload([], CALENDAR, { now: from, statuses: STATUSES })
        .weeks.map((week) => `${week.year}-W${week.week}`),
    server: state.server,
    viewer,
    popups: state.popups,
    popup: (index) => state.popups.find((_, position) => position === index),
    closedPopups: () => state.closed,
    setStatuses: (statuses) => {
      state.statuses.set(statusValue(statuses))
    },
    refreshProjects: () => {
      state.projects.set(projectValue(state.server, viewer))
    },
    storeSubscriptions: () => state.storeSubscriptions,
    holdProject: (id) => {
      let release: () => void = () => {}
      state.projectHolds.set(
        id,
        new Promise<void>((resolve) => {
          release = resolve
        })
      )
      return () => {
        state.projectHolds.delete(id)
        release()
      }
    },
    selectProject: (id): void => {
      state.selectProject(id)
    },
    modes: (team) =>
      team === undefined
        ? undefined
        : Array.from(team.target.querySelectorAll<HTMLElement>('[data-mode]')).map((button): [string, string] => [
            button.dataset.mode ?? '',
            trimmed(button)
          ]),
    selectMode: (team, mode) => {
      elementOf(team, `[data-mode="${mode}"]`)?.click()
    },
    click: (mounted, selector) => {
      elementOf(mounted, selector)?.click()
    },
    element: elementOf,
    rows: (view) => {
      if (view === undefined) return undefined
      return Array.from(view.target.querySelectorAll<HTMLElement>('[data-id="workload-row"]')).map((row) => {
        const cells = cellsOf(row)
        return {
          person: row.dataset.person ?? '',
          hours: cells.map((it) => hoursOf(it) ?? ''),
          levels: cells.map((it) => it.dataset.level ?? '')
        }
      })
    },
    weeks: (view) =>
      view === undefined
        ? undefined
        : Array.from(view.target.querySelectorAll<HTMLElement>('[data-id="workload-week"]')).map(
            (it) => it.dataset.week ?? ''
          ),
    cell: (view, person, week) => cellsOf(rowOf(view, person)).find((_, index) => index === week),
    hours: hoursOf,
    texts: (mounted, selector) => (mounted === undefined ? undefined : textsIn(mounted.target, selector)),
    lines: (list) => {
      if (list === undefined) return undefined
      return {
        lines: Array.from(list.target.querySelectorAll<HTMLElement>('[data-id="workload-list-line"]')).map((line) => ({
          identifier: trimmed(line.querySelector('.identifier')),
          title: trimmed(line.querySelector('a')),
          href: line.querySelector('a')?.getAttribute('href') ?? '',
          hours: hoursOf(line) ?? ''
        })),
        sum: hoursOf(elementOf(list, '[data-id="workload-list-sum"]')) ?? ''
      }
    },
    opened: () => state.opened,
    settle: async () => {
      for (let round = 0; round < 8; round++) await Promise.resolve()
      await runtime().tick()
      for (let round = 0; round < 8; round++) await Promise.resolve()
    },
    tick: (next): void => {
      clock.set(next)
    },
    destroy: () => {
      for (const handle of [...state.mounted].reverse()) handle.$destroy()
      for (const { handle } of [...state.popups].reverse()) handle.close()
      const { closeTooltip } = runtime().load(resolve(UI, 'tooltips.ts')) as Pick<typeof UIApi, 'closeTooltip'>
      closeTooltip()
    }
  }
}
