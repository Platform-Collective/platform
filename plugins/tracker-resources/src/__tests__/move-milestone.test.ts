/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface MountedComponent {
  $destroy: () => void
}
type ComponentConstructor = new (options: {
  target: HTMLElement
  props: Record<string, unknown>
}) => MountedComponent
interface ComponentRuntime {
  evaluate: (source: string, filename: string) => Record<string, unknown>
  load: (filename: string) => Record<string, unknown>
  modules: Map<string, unknown>
}
interface TestDoc {
  _id: string
  space?: string
  label?: string
}
interface Popup {
  props: { milestones: TestDoc[] }
  close: (value: unknown) => void
}

const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => ComponentRuntime
}

const issuesDir = resolve(__dirname, '../components/issues')
const parent = {
  _id: 'parent',
  space: 'origin',
  attachedTo: 'no-parent',
  component: null,
  milestone: 'origin-release',
  startDate: 1000,
  dueDate: 2000
}
const child = { ...parent, _id: 'child', attachedTo: 'parent' }
const projects = ['origin', 'first', 'second', 'created'].map((_id) => ({ _id, _class: 'Project', type: 'workflow' }))
const release = { _id: 'origin-release', space: 'origin', label: 'Release' }
const firstRelease = { _id: 'first-release', space: 'first', label: 'Release' }
const secondRelease = { _id: 'second-release', space: 'second', label: 'Release' }
const firstOther = { _id: 'first-other', space: 'first', label: 'Other' }

const mounted: MountedComponent[] = []
afterEach(() => {
  for (const component of mounted.splice(0)) component.$destroy()
  document.body.innerHTML = ''
})

async function settle (): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Mount the real dialog and its replacement list; only the shared controls and services are substituted. */
async function openMove (
  milestones: TestDoc[],
  options: { validate?: () => void, collect?: () => Array<typeof parent> } = {}
): Promise<{
    selectProject: (id: string) => Promise<void>
    click: (selector: string, index?: number) => Promise<void>
    choices: () => string[]
    popups: Popup[]
    submit: () => Promise<unknown>
    moved: () => Record<string, Record<string, unknown>> | undefined
    move: jest.Mock
    createDoc: jest.Mock
  }> {
  const { evaluate, load, modules } = componentRuntime()
  const stub = (name: string, source: string): unknown => evaluate(source, resolve(__dirname, `${name}.svelte`)).default
  const store = (value: unknown): unknown => ({
    subscribe: (publish: (value: unknown) => void) => {
      publish(value)
      return () => {}
    }
  })
  const popups: Popup[] = []
  const move = jest.fn(async (..._args: unknown[]) => {})
  const createDoc = jest.fn()
  const card: { okAction?: () => Promise<void> } = {}
  let selectSpace: (id: string) => void = () => {}
  const select = (clazz: string, query: { _id?: string | { $in: string[] }, space?: string }): TestDoc[] => {
    const docs: TestDoc[] = clazz === 'Project' ? projects : clazz === 'Milestone' ? milestones : []
    return docs.filter(
      (it) =>
        (query.space === undefined || it.space === query.space) &&
        (query._id === undefined ||
          (typeof query._id === 'string' ? it._id === query._id : query._id.$in.includes(it._id)))
    )
  }

  const empty = stub('Empty', '')
  const text = stub('Text', '<script>export let label;</script><span>{label}</span>')
  const button = stub('Button', '<button class="choice" on:click><slot name="content" /></button>')
  const presenter = { default: stub('Presenter', '<script>export let value;</script><span>{value?.label ?? ""}</span>') }
  modules.set('test-card', { card })
  modules.set('test-space', {
    connect: (fn: (id: string) => void) => {
      selectSpace = fn
    }
  })
  modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  modules.set('@hcengineering/core', {})
  modules.set('@hcengineering/platform', {
    Severity: { ERROR: 'ERROR' },
    Status: class {
      constructor (
        readonly severity: string,
        readonly code: string
      ) {}
    },
    PlatformError: class extends Error {
      constructor (readonly status: unknown) {
        super()
      }
    }
  })
  modules.set('@hcengineering/presentation', {
    Card: stub(
      'Card',
      `<script>
        import { card } from 'test-card'
        export let okAction
        export let backAction
        export let numberOfBlocks = 0
        $: card.okAction = okAction
      </script>
      <button class="manage" on:click={backAction} />
      <slot />{#each Array(numberOfBlocks) as _, block}<slot name="blocks" {block} />{/each}<slot name="footer" />`
    ),
    SpaceSelector: stub(
      'SpaceSelector',
      `<script>
        import { connect } from 'test-space'
        export let space
        connect((id) => { space = id })
      </script>`
    ),
    getClient: () => ({
      getHierarchy: () => ({ getClass: () => ({ label: 'Project' }) }),
      findAll: async (clazz: string, query: { _id?: string }) => select(clazz, query),
      createDoc
    }),
    createQuery: () => ({
      query: (clazz: string, query: { _id?: string }, publish: (res: TestDoc[]) => void) => {
        publish(select(clazz, query))
      }
    })
  })
  modules.set('@hcengineering/tracker', {})
  modules.set('@hcengineering/ui', {
    default: { string: { Cancel: 'Cancel', NotSelected: 'Not selected' } },
    Button: button,
    Grid: stub('Grid', '<div><slot /></div>'),
    IconArrowRight: empty,
    IconForward: empty,
    Label: text,
    Spinner: empty,
    Toggle: stub(
      'Toggle',
      `<script>
        import { createEventDispatcher } from 'svelte'
        const dispatch = createEventDispatcher()
      </script>
      <button class="keep-original" on:click={() => dispatch('change')} />`
    ),
    tooltip: () => {},
    eventToHTMLElement: () => undefined,
    showPopup: (_component: unknown, props: Popup['props'], _element: unknown, close: Popup['close']) => {
      popups.push({ props, close })
    }
  })
  modules.set('@hcengineering/view', { default: { string: { Move: 'Move' } } })
  modules.set('../../component', { componentStore: store({ get: () => undefined, filter: () => [] }) })
  const plugin = {
    default: {
      class: { Project: 'Project', Component: 'Component', Milestone: 'Milestone', Issue: 'Issue' },
      component: {},
      icon: {},
      ids: { NoParent: 'no-parent' },
      string: { SelectReplacement: 'SelectReplacement', NoMilestone: 'No Milestone' }
    }
  }
  modules.set('../../plugin', plugin)
  modules.set('../../../plugin', plugin)
  modules.set('../../projectPermissions', { canCreateProject: async () => true })
  modules.set('../../utils', {
    collectIssues: async () => options.collect?.() ?? [child, parent],
    moveIssueToSpace: move,
    validateIssueMoveAssignees: options.validate ?? (() => {})
  })
  for (const id of [
    '../projects/ProjectPresenter.svelte',
    './IssuePresenter.svelte',
    './PriorityEditor.svelte',
    './TitlePresenter.svelte',
    './move/ComponentMovePresenter.svelte',
    '../../components/ComponentPresenter.svelte',
    '../../components/ComponentRefPresenter.svelte',
    './ComponentReplacementPopup.svelte',
    './MilestoneReplacementPopup.svelte'
  ]) {
    modules.set(id, { default: empty })
  }
  modules.set('../../milestones/MilestonePresenter.svelte', presenter)

  const Move = load(resolve(issuesDir, 'Move.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  mounted.push(new Move({ target, props: { selected: parent } }))
  await settle()

  return {
    selectProject: async (id) => {
      selectSpace(id)
      await settle()
    },
    click: async (selector, index = 0) => {
      target.querySelectorAll<HTMLElement>(selector)[index]?.click()
      await settle()
    },
    choices: () =>
      Array.from(target.querySelectorAll('.choice'))
        .map((it) => it.textContent?.trim() ?? '')
        .filter((it) => it !== ''),
    popups,
    submit: async () => {
      const error = await card.okAction?.().then(
        () => undefined,
        (err) => err
      )
      await settle()
      return error
    },
    moved: () => {
      if (move.mock.calls.length === 0) return undefined
      return Object.fromEntries(move.mock.calls[0][3] as Map<string, Record<string, unknown>>)
    },
    move,
    createDoc
  }
}

/** Index of the replacement button; the first button opens the attributes of single issues. */
const REPLACEMENT = 1

it('moves the issue and its sub-issue to the milestone with the same name and leaves the dates alone', async () => {
  const dialog = await openMove([release, firstRelease])
  await dialog.selectProject('first')

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.moved()).toEqual({ parent: { milestone: 'first-release' }, child: { milestone: 'first-release' } })
})

it('does not move an issue while its milestone has no replacement', async () => {
  const dialog = await openMove([release, firstOther])
  await dialog.selectProject('first')

  const error = await dialog.submit()

  expect(dialog.move).not.toHaveBeenCalled()
  expect(error).toMatchObject({ status: { code: 'SelectReplacement' } })
  expect(dialog.choices()).toEqual(['Not selected'])
})

it.each([
  ['another milestone', 'first-other', 'Other'],
  ['no milestone', null, 'No Milestone']
])('applies %s to the issue and its sub-issue', async (_name, value, label) => {
  const dialog = await openMove([release, firstOther, secondRelease])
  await dialog.selectProject('first')
  await dialog.click('.choice', REPLACEMENT)
  expect(dialog.popups.map((it) => it.props.milestones)).toEqual([[firstOther]])
  dialog.popups[0].close(value)
  await settle()
  expect(dialog.choices()).toEqual([label])

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.moved()).toEqual({ parent: { milestone: value }, child: { milestone: value } })
})

it('uses the milestone of the last selected project', async () => {
  const dialog = await openMove([release, firstRelease, secondRelease])
  await dialog.selectProject('first')
  await dialog.selectProject('second')

  await dialog.submit()

  expect(dialog.moved()?.parent.milestone).toBe('second-release')
})

it('forgets a choice when another project is selected', async () => {
  const dialog = await openMove([release, firstOther])
  await dialog.selectProject('first')
  await dialog.click('.choice', REPLACEMENT)
  expect(dialog.popups).toHaveLength(1)
  dialog.popups[0].close(null)
  await settle()

  await dialog.selectProject('second')

  expect(dialog.choices()).toEqual(['Not selected'])
})

it('lets a single issue differ from the choice for all issues', async () => {
  const dialog = await openMove([release, firstOther])
  await dialog.selectProject('first')
  await dialog.click('.choice', REPLACEMENT)
  expect(dialog.popups).toHaveLength(1)
  dialog.popups[0].close('first-other')
  await dialog.click('.manage')
  expect(dialog.choices()).toEqual(['Other', 'Other'])
  await dialog.click('.choice', 0)
  dialog.popups[1].close(null)
  await settle()
  expect(dialog.choices()).toEqual(['No Milestone', 'Other'])

  await dialog.submit()

  expect(dialog.moved()).toEqual({ child: { milestone: null }, parent: { milestone: 'first-other' } })
})

it('asks for a milestone when the original attributes are kept', async () => {
  const dialog = await openMove([release])
  await dialog.selectProject('first')
  await dialog.click('.keep-original')

  expect(dialog.choices()).toEqual(['Not selected'])
  await dialog.submit()
  expect(dialog.move).not.toHaveBeenCalled()
})

it('clears the milestone when moving into a project created from the dialog', async () => {
  const dialog = await openMove([release, firstRelease])
  await dialog.selectProject('created')
  await dialog.click('.choice', REPLACEMENT)
  expect(dialog.popups.map((it) => it.props.milestones)).toEqual([[]])
  dialog.popups[0].close(null)
  await settle()

  await dialog.submit()

  expect(dialog.move.mock.calls[0][2]).toMatchObject({ _id: 'created' })
  expect(dialog.moved()?.parent.milestone).toBeNull()
})

it('reports a missing required assignee before asking for a milestone', async () => {
  const failure = new Error('assignee required')
  const dialog = await openMove([release], {
    validate: () => {
      throw failure
    }
  })
  await dialog.selectProject('first')

  expect(await dialog.submit()).toBe(failure)
  expect(dialog.move).not.toHaveBeenCalled()
})

it('checks the milestone of a sub-issue that was added while the dialog was open', async () => {
  const plain = { ...parent, milestone: null as unknown as string }
  let issues = [plain]
  const dialog = await openMove([release], { collect: () => issues })
  await dialog.selectProject('first')
  expect(dialog.choices()).toEqual([])

  issues = [child, plain]
  await dialog.submit()

  expect(dialog.move).not.toHaveBeenCalled()
  expect(dialog.choices()).toEqual(['Not selected'])
})
