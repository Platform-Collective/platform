/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { besideTest, componentRuntime, type ComponentConstructor, type MountedComponent } from './component-fixture'

interface TestDoc {
  _id: string
  space?: string
  label?: string
}
interface Popup {
  props: { milestones: TestDoc[] }
  close: (value: unknown) => void
}

const parent = {
  _id: 'parent',
  space: 'origin',
  attachedTo: 'no-parent',
  component: null as string | null,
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

/** Index of the replacement button; the first button opens the attributes of single issues. */
const REPLACEMENT = 1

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
  options: {
    validate?: () => void
    collect?: () => Array<typeof parent>
    components?: TestDoc[]
    read?: () => Promise<void>
    load?: () => Promise<void>
    selected?: typeof parent
    realCard?: boolean
  } = {}
): Promise<{
  selectProject: (id: string) => Promise<void>
  click: (selector: string, index?: number) => Promise<void>
  choices: () => string[]
  popups: Popup[]
  submit: () => Promise<unknown>
  choose: (value: unknown) => Promise<void>
  updateMilestones: (milestones: TestDoc[]) => Promise<void>
  error: () => string | undefined
  moved: () => Record<string, Record<string, unknown>> | undefined
  move: jest.Mock
  createDoc: jest.Mock
  canSave: () => boolean | undefined
  controls: () => { selector?: boolean, choices: boolean[] }
}> {
  const { evaluate, load, modules } = componentRuntime()
  const stub = (name: string, source: string): unknown => evaluate(source, besideTest(`${name}.svelte`)).default
  const store = (value: unknown): unknown => ({
    subscribe: (publish: (value: unknown) => void) => {
      publish(value)
      return () => {}
    }
  })
  const popups: Popup[] = []
  const move = jest.fn(async (..._args: unknown[]) => {})
  const components = options.components ?? []
  const createDoc = jest.fn(async (_class: string, space: string, attributes: Record<string, unknown>) => {
    const component = { ...attributes, _id: 'created-component', _class, space }
    components.push(component)
    return component._id
  })
  const card: { okAction?: () => Promise<void>, canSave?: boolean } = {}
  const selector: { readonly?: boolean } = {}
  let selectSpace: (id: string) => void = () => {}
  let publishMilestones: (milestones: TestDoc[]) => void = () => {}
  const select = (clazz: string, query: { _id?: string | { $in: string[] }, space?: string }): TestDoc[] => {
    const docs: TestDoc[] =
      clazz === 'Project' ? projects : clazz === 'Milestone' ? milestones : clazz === 'Component' ? components : []
    return docs.filter(
      (it) =>
        (query.space === undefined || it.space === query.space) &&
        (query._id === undefined ||
          (typeof query._id === 'string' ? it._id === query._id : query._id.$in.includes(it._id)))
    )
  }

  const collect = (): Array<typeof parent> => options.collect?.() ?? [child, parent]

  const empty = stub('Empty', '')
  const text = stub('Text', '<script>export let label;</script><span>{label}</span>')
  const button = stub(
    'Button',
    '<script>export let disabled = false;</script><button class="choice" {disabled} on:click><slot name="content" /></button>'
  )
  const presenter = {
    default: stub('Presenter', '<script>export let value;</script><span>{value?.label ?? ""}</span>')
  }
  modules.set('test-card', { card })
  modules.set('test-space', {
    selector,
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
    },
    unknownError: (error: { status?: unknown, message?: string }) =>
      error.status ?? { severity: 'ERROR', code: 'UnknownError', params: { message: error.message } }
  })
  const presentationPath = resolve(besideTest('../../../../packages/presentation/src'))
  modules.set(presentationPath, { default: { string: { Create: 'Create' } } })
  modules.set(`${presentationPath}/components/icons/Forward.svelte`, { default: empty })
  modules.set('@hcengineering/presentation', {
    Card: stub(
      'Card',
      `<script>
        import { card } from 'test-card'
        export let okAction
        export let backAction
        export let canSave
        export let numberOfBlocks = 0
        $: card.okAction = okAction
        $: card.canSave = canSave
      </script>
      <button class="manage" on:click={backAction} />
      <slot />{#each Array(numberOfBlocks) as _, block}<slot name="blocks" {block} />{/each}<slot name="footer" />`
    ),
    SpaceSelector: stub(
      'SpaceSelector',
      `<script>
        import { connect, selector } from 'test-space'
        export let space
        export let readonly = false
        $: selector.readonly = readonly
        connect((id) => { space = id })
      </script>`
    ),
    getClient: () => ({
      getHierarchy: () => ({ getClass: () => ({ label: 'Project' }) }),
      findAll: async (clazz: string, query: { _id?: string }) => {
        await options.read?.()
        return select(clazz, query)
      },
      createDoc
    }),
    createQuery: () => ({
      query: (clazz: string, query: { _id?: string }, publish: (res: TestDoc[]) => void) => {
        if (clazz === 'Milestone') publishMilestones = publish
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
    IconBack: empty,
    IconClose: empty,
    IconForward: empty,
    Label: text,
    Scroller: stub('Scroller', '<slot />'),
    Spinner: empty,
    Status: stub(
      'Status',
      '<script>export let status;</script><div role="alert">{status.code}:{status.params?.message ?? ""}</div>'
    ),
    deviceOptionsStore: store({ isMobile: false }),
    getFocusManager: () => undefined,
    resizeObserver: () => ({}),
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
  if (options.realCard === true) {
    ;(modules.get('@hcengineering/presentation') as { Card: unknown }).Card = load(
      `${presentationPath}/components/Card.svelte`
    ).default
  }
  modules.set('@hcengineering/view', { default: { string: { Move: 'Move' } } })
  modules.set('../../component', {
    componentStore: store({
      get: (id: string) => components.find((it) => it._id === id),
      filter: (predicate: (component: TestDoc) => boolean) => components.filter(predicate)
    })
  })
  const plugin = {
    default: {
      class: { Project: 'Project', Component: 'Component', Milestone: 'Milestone', Issue: 'Issue' },
      component: {},
      icon: {},
      ids: { NoParent: 'no-parent' },
      string: {
        SelectReplacement: 'SelectReplacement',
        MoveIssuesFailed: 'MoveIssuesFailed',
        NoMilestone: 'No Milestone'
      }
    }
  }
  modules.set('../../plugin', plugin)
  modules.set('../../../plugin', plugin)
  modules.set('../../projectPermissions', { canCreateProject: async () => true })
  modules.set('../../utils', {
    collectIssues: async () => {
      await options.load?.()
      return collect()
    },
    collectIssueMove: async () => ({ documents: collect(), issues: collect() }),
    moveIssueToSpace: move,
    validateIssueMoveAssignees: options.validate ?? (() => {})
  })
  for (const id of [
    '../projects/ProjectPresenter.svelte',
    './IssuePresenter.svelte',
    './PriorityEditor.svelte',
    './TitlePresenter.svelte',
    '../../components/ComponentPresenter.svelte',
    '../../components/ComponentRefPresenter.svelte',
    './ComponentReplacementPopup.svelte',
    './MilestoneReplacementPopup.svelte'
  ]) {
    modules.set(id, { default: empty })
  }
  modules.set('../../milestones/MilestonePresenter.svelte', presenter)

  const Move = load(besideTest('../components/issues/Move.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  mounted.push(new Move({ target, props: { selected: options.selected ?? parent } }))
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
      if (options.realCard === true) {
        target
          .querySelector('form')
          ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
        await settle()
        return undefined
      }
      const error = await card.okAction?.().then(
        () => undefined,
        (err) => err
      )
      await settle()
      return error
    },
    choose: async (value) => {
      const option = Array.from(target.querySelectorAll<HTMLElement>('.choice')).find(
        (it) => it.textContent?.trim() === 'Not selected'
      )
      if (option === undefined) throw new Error('Replacement choice not found')
      option.click()
      await settle()
      popups[popups.length - 1].close(value)
      await settle()
    },
    updateMilestones: async (updated) => {
      milestones.splice(0, milestones.length, ...updated)
      publishMilestones(updated)
      await settle()
    },
    error: () => target.querySelector('[role="alert"]')?.textContent ?? undefined,
    moved: () => {
      if (move.mock.calls.length === 0) return undefined
      return Object.fromEntries(move.mock.calls[0][3] as Map<string, Record<string, unknown>>)
    },
    move,
    createDoc,
    canSave: () => card.canSave,
    controls: () => ({
      selector: selector.readonly,
      choices: Array.from(target.querySelectorAll<HTMLButtonElement>('.choice'))
        .slice(REPLACEMENT)
        .map((it) => it.disabled)
    })
  }
}

const sourceComponent = {
  _id: 'source-component',
  _class: 'Component',
  space: 'origin',
  label: 'Shared component',
  description: 'Component description',
  lead: null
}
const targetComponent = { ...sourceComponent, _id: 'target-component', space: 'first' }
const selectedComponent = { ...targetComponent, _id: 'selected-component', label: 'Selected component' }

it('creates one missing component for multiple issues and their sub-issues when keeping original attributes', async () => {
  const root = { ...parent, component: sourceComponent._id }
  const subIssue = { ...child, component: sourceComponent._id }
  const dialog = await openMove([release, firstRelease], {
    components: [sourceComponent],
    collect: () => [subIssue, root]
  })
  await dialog.selectProject('first')
  await dialog.click('.keep-original')

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.createDoc).toHaveBeenCalledTimes(1)
  expect(dialog.createDoc).toHaveBeenCalledWith('Component', 'first', {
    label: sourceComponent.label,
    attachments: 0,
    description: sourceComponent.description,
    comments: 0,
    lead: null
  })
  expect(dialog.moved()).toEqual({
    parent: {
      component: 'created-component',
      createComponent: false,
      useComponent: false,
      milestone: 'first-release'
    },
    child: {
      component: 'created-component',
      createComponent: false,
      useComponent: false,
      milestone: 'first-release'
    }
  })
})

it('uses an existing target component with the same name when keeping original attributes', async () => {
  const root = { ...parent, component: sourceComponent._id }
  const dialog = await openMove([release, firstRelease], {
    components: [sourceComponent, targetComponent],
    collect: () => [root]
  })
  await dialog.selectProject('first')
  await dialog.click('.keep-original')

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.createDoc).not.toHaveBeenCalled()
  expect(dialog.moved()).toEqual({
    parent: {
      component: targetComponent._id,
      createComponent: false,
      useComponent: false,
      milestone: 'first-release'
    }
  })
})

it('uses the created component when creation is chosen in Manage attributes', async () => {
  const root = { ...parent, component: sourceComponent._id }
  const dialog = await openMove([release, firstRelease], {
    components: [sourceComponent],
    collect: () => [root]
  })
  await dialog.selectProject('first')
  await dialog.click('.keep-original')
  await dialog.click('.manage')
  await dialog.click('.choice')
  expect(dialog.popups).toHaveLength(1)
  dialog.popups[0].close({ create: sourceComponent._id })
  await settle()

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.createDoc).toHaveBeenCalledTimes(1)
  expect(dialog.moved()).toEqual({
    parent: {
      component: 'created-component',
      createComponent: true,
      useComponent: true,
      milestone: 'first-release'
    }
  })
})

it('keeps an individually chosen target component when keeping original attributes', async () => {
  const root = { ...parent, component: sourceComponent._id }
  const dialog = await openMove([release, firstRelease], {
    components: [sourceComponent, selectedComponent],
    collect: () => [root]
  })
  await dialog.selectProject('first')
  await dialog.click('.keep-original')
  await dialog.click('.manage')
  await dialog.click('.choice')
  dialog.popups[0].close(selectedComponent._id)
  await settle()

  expect(await dialog.submit()).toBeUndefined()
  expect(dialog.moved()?.parent.component).toBe(selectedComponent._id)
})

it('discards an individual component choice after changing target project', async () => {
  const root = { ...parent, component: sourceComponent._id }
  const secondComponent = { ...sourceComponent, _id: 'second-component', space: 'second' }
  const dialog = await openMove([release, firstRelease, secondRelease], {
    components: [sourceComponent, selectedComponent, secondComponent],
    collect: () => [root]
  })
  await dialog.selectProject('first')
  await dialog.click('.keep-original')
  await dialog.click('.manage')
  await dialog.click('.choice')
  dialog.popups[0].close(selectedComponent._id)
  await settle()
  await dialog.selectProject('second')

  expect(await dialog.submit()).toBeUndefined()
  expect(dialog.moved()?.parent.component).toBe(secondComponent._id)
})

it('clears a component that no longer exists when keeping original attributes', async () => {
  const root = { ...parent, component: 'deleted-component' }
  const dialog = await openMove([release, firstRelease], { collect: () => [root] })
  await dialog.selectProject('first')
  await dialog.click('.keep-original')

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.createDoc).not.toHaveBeenCalled()
  expect(dialog.moved()).toEqual({
    parent: { component: null, createComponent: false, useComponent: false, milestone: 'first-release' }
  })
})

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

it('clears a missing replacement error after a replacement is chosen', async () => {
  const plain = { ...parent, milestone: null as unknown as string }
  let issues = [plain]
  const dialog = await openMove([release, firstOther], { collect: () => issues, realCard: true })
  await dialog.selectProject('first')
  issues = [parent]

  await dialog.submit()
  expect(dialog.error()).toBe('SelectReplacement:')

  await dialog.choose('first-other')

  expect(dialog.error()).toBeUndefined()
})

it('keeps an unrelated action error after a replacement is chosen', async () => {
  const plain = { ...parent, milestone: null as unknown as string }
  let issues = [plain]
  const dialog = await openMove([release, firstOther], {
    collect: () => issues,
    realCard: true,
    validate: () => {
      throw new Error('assignee required')
    }
  })
  await dialog.selectProject('first')
  issues = [parent]

  await dialog.submit()
  expect(dialog.error()).toBe('UnknownError:assignee required')

  await dialog.choose('first-other')

  expect(dialog.error()).toBe('UnknownError:assignee required')
})

it('enables Move as soon as a missing milestone choice is made', async () => {
  const dialog = await openMove([release, firstOther])
  await dialog.selectProject('first')
  expect(dialog.canSave()).toBe(false)

  await dialog.click('.choice', REPLACEMENT)
  dialog.popups[0].close('first-other')
  await settle()

  expect(dialog.canSave()).toBe(true)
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

it('uses a newly unique equivalent when the selected duplicate disappears', async () => {
  const duplicate = { ...firstRelease, _id: 'first-duplicate' }
  const dialog = await openMove([release, firstRelease, duplicate])
  await dialog.selectProject('first')
  await dialog.choose(firstRelease._id)
  expect(dialog.canSave()).toBe(true)

  await dialog.updateMilestones([release, duplicate])

  expect(dialog.canSave()).toBe(true)
  expect(await dialog.submit()).toBeUndefined()
  expect(dialog.moved()).toEqual({ parent: { milestone: duplicate._id }, child: { milestone: duplicate._id } })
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

it('requires a new choice when an individual replacement disappears during submission', async () => {
  let open: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const dialog = await openMove([release, firstOther], {
    read: async () => {
      await gate
    }
  })
  await dialog.selectProject('first')
  await dialog.choose(null)
  await dialog.click('.manage')
  await dialog.click('.choice', 0)
  dialog.popups[1].close(firstOther._id)
  await settle()
  expect(dialog.choices()).toEqual(['Other', 'No Milestone'])

  const submitted = dialog.submit()
  await settle()
  await dialog.updateMilestones([release])
  open()

  expect(await submitted).toMatchObject({ status: { code: 'SelectReplacement' } })
  expect(dialog.move).not.toHaveBeenCalled()
})

it('moves with original attributes after choosing a replacement for an unmatched milestone', async () => {
  const dialog = await openMove([release, firstOther])
  await dialog.selectProject('first')
  await dialog.click('.keep-original')

  expect(dialog.choices()).toEqual(['Not selected'])
  expect(dialog.canSave()).toBe(false)
  expect(await dialog.submit()).toMatchObject({ status: { code: 'SelectReplacement' } })
  expect(dialog.move).not.toHaveBeenCalled()

  await dialog.click('.choice', REPLACEMENT)
  dialog.popups[0].close('first-other')
  await settle()
  expect(dialog.canSave()).toBe(true)
  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.moved()).toEqual({
    parent: { milestone: 'first-other', createComponent: false, useComponent: false },
    child: { milestone: 'first-other', createComponent: false, useComponent: false }
  })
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

it('keeps Move disabled until the issues finish loading', async () => {
  let finish: () => void = () => {}
  const loading = new Promise<void>((resolve) => {
    finish = resolve
  })
  const dialog = await openMove([release, firstRelease], {
    load: async () => {
      await loading
    }
  })
  await dialog.selectProject('first')

  expect(dialog.canSave()).toBe(false)

  finish()
  await settle()
  expect(dialog.canSave()).toBe(true)
})

it('moves issues without a milestone without reading milestones', async () => {
  const read = jest.fn(async () => {})
  const plain = { ...parent, milestone: null as unknown as string }
  const dialog = await openMove([release, firstOther], {
    collect: () => [{ ...plain, _id: 'child', attachedTo: 'parent' }, plain],
    read
  })
  await dialog.selectProject('first')

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.move.mock.calls[0][2]).toMatchObject({ _id: 'first' })
  expect(dialog.moved()).toEqual({ parent: {}, child: {} })
  expect(read).not.toHaveBeenCalled()
})

it('moves nothing when the project changes while the move is prepared', async () => {
  let open: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const dialog = await openMove([release, firstRelease, secondRelease], {
    read: async () => {
      await gate
    }
  })
  await dialog.selectProject('first')

  const submitted = dialog.submit()
  await dialog.selectProject('second')
  open()
  const error = await submitted

  expect(dialog.move).not.toHaveBeenCalled()
  expect(dialog.createDoc).not.toHaveBeenCalled()
  expect(error).toMatchObject({ status: { code: 'MoveIssuesFailed' } })
})

it('locks the project and the replacements while the move is prepared', async () => {
  let open: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const dialog = await openMove([release], {
    read: async () => {
      await gate
    }
  })
  await dialog.selectProject('first')
  expect(dialog.controls()).toEqual({ selector: false, choices: [false] })

  const submitted = dialog.submit()
  await settle()
  expect(dialog.controls()).toEqual({ selector: true, choices: [true] })

  open()
  await submitted
  expect(dialog.controls()).toEqual({ selector: false, choices: [false] })
})

it('uses the current milestone of a sub-issue that changed while the dialog was open', async () => {
  const originOther = { _id: 'origin-other', space: 'origin', label: 'Other' }
  let issues = [child, parent]
  const dialog = await openMove([release, originOther, firstRelease, firstOther], { collect: () => issues })
  await dialog.selectProject('first')
  issues = [{ ...child, milestone: 'origin-other' }, parent]

  await dialog.submit()

  expect(dialog.moved()).toEqual({ child: { milestone: 'first-other' }, parent: { milestone: 'first-release' } })
})

it('does not reuse the milestones of a failed attempt', async () => {
  const originOther = { _id: 'origin-other', space: 'origin', label: 'Other' }
  const secondOther = { _id: 'second-other', space: 'second', label: 'Other' }
  const root = { ...parent, milestone: 'origin-other' }
  let issues = [child, root]
  const dialog = await openMove([release, originOther, firstRelease, secondOther], { collect: () => issues })
  await dialog.selectProject('first')
  expect(await dialog.submit()).toMatchObject({ status: { code: 'SelectReplacement' } })

  issues = [{ ...child, milestone: null as unknown as string }, root]
  await dialog.selectProject('second')
  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.moved()).toEqual({ child: {}, parent: { milestone: 'second-other' } })
})

it('drops a parent that stays behind and keeps one that joins the move before a retry', async () => {
  let issues = [{ ...child, attachedTo: 'stays-behind' }, parent]
  const dialog = await openMove([release], { collect: () => issues })
  await dialog.selectProject('first')
  expect(await dialog.submit()).toMatchObject({ status: { code: 'SelectReplacement' } })

  issues = [child, parent]
  await dialog.click('.choice', REPLACEMENT)
  dialog.popups[0].close(null)
  await settle()
  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.moved()).toEqual({ child: { milestone: null }, parent: { milestone: null } })
})

it('detaches a sub-issue whose parent is not moved', async () => {
  const dialog = await openMove([release, firstRelease], {
    selected: child,
    collect: () => [child]
  })
  await dialog.selectProject('first')

  expect(await dialog.submit()).toBeUndefined()

  expect(dialog.moved()).toEqual({
    child: { milestone: 'first-release', attachedTo: 'no-parent', attachedToClass: 'Issue' }
  })
})
