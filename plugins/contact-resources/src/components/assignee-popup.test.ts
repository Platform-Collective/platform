/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { type Contact, type Employee, setCurrentEmployee } from '@hcengineering/contact'
import { type Ref } from '@hcengineering/core'
import { resolve } from 'node:path'

interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent) => void) => void
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)
const ui = resolve(__dirname, '../../../../packages/ui/src')

type Person = Pick<Contact, '_id' | 'name'>
type People = Person[] & { total?: number }
type Refs = Array<Ref<Contact>>
interface Category {
  label: string
  func: (refs: Refs) => Promise<Refs>
}

const person = (id: string, name: string): Person => ({ _id: id as Ref<Contact>, name })
const anna = person('anna', 'Smith,Anna')
const bob = person('bob', 'Smith,Bob')
const carl = person('carl', 'Smith,Carl')
const dora = person('dora', 'Smith,Dora')
const everyone = [anna, bob, carl, dora]

/** A suggestion group whose answers are given by the test, one per call. */
function controlledGroup (label: string): Category & {
  calls: Array<{ refs: Refs, resolve: (refs: Refs) => void, reject: (error: Error) => void }>
} {
  const calls: Array<{ refs: Refs, resolve: (refs: Refs) => void, reject: (error: Error) => void }> = []
  return {
    label,
    calls,
    func: async (refs) =>
      await new Promise<Refs>((resolve, reject) => {
        calls.push({ refs, resolve, reject })
      })
  }
}

const instantGroup = (label: string, refs: Refs): Category => ({ label, func: async () => refs })
const failedResult = (): People => Object.assign([], { total: -1 })

interface Popup {
  close: jest.Mock
  dismiss: jest.Mock
  type: (search: string) => Promise<void>
  answer: (people: People) => Promise<void>
  retry: () => Promise<void>
  press: (code: string) => Promise<void>
  settle: () => Promise<void>
  /** Group headers prefixed with "#" and person ids in display order. */
  rows: () => string[]
  highlighted: () => string | undefined
  loading: () => boolean
}

type PopupConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

const handleError = jest.fn()
const query = jest.fn((..._args: unknown[]) => true)
const findAll = jest.fn()
let compact = false
let AssigneePopup: PopupConstructor
let tick: () => Promise<void>
let mounted: MountedComponent | undefined

// Compiling the components takes most of the time, so all tests share one runtime
beforeAll(() => {
  const runtime = componentRuntime()
  const { modules, load, evaluate } = runtime
  tick = runtime.tick
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, `test-${name}.svelte`)).default
  const empty = stub('empty', '')
  const action = (): { destroy: () => void } => ({ destroy: () => {} })

  modules.set(ui, { mouseAttractor: (handler: () => void) => handler, resizeObserver: action })
  modules.set(resolve(ui, 'components/Lazy.svelte'), { default: empty })
  modules.set('@hcengineering/analytics', { Analytics: { handleError } })
  modules.set('@hcengineering/contact', jest.requireActual('@hcengineering/contact'))
  modules.set('@hcengineering/core', jest.requireActual('@hcengineering/core'))
  modules.set('@hcengineering/platform', {
    translateCB: (label: string, _params: unknown, _language: unknown, callback: (text: string) => void) => {
      callback(label)
    }
  })
  modules.set('@hcengineering/presentation', {
    default: { string: {} },
    createQuery: () => ({ query }),
    getClient: () => ({ getHierarchy: () => ({ isDerived: () => true }), client: { findAll } })
  })
  modules.set('@hcengineering/theme', {
    themeStore: {
      subscribe: (run: (value: unknown) => void) => {
        run({ language: 'en' })
        return () => {}
      }
    }
  })
  modules.set('@hcengineering/ui', {
    default: { string: { Cancel: 'cancel' } },
    Button: stub('button', '<script>export let label</script><button data-action={label} on:click></button>'),
    EditWithIcon: stub(
      'search',
      '<script>export let value; export let loading; let input; export function focus () { input?.focus() }</script><input bind:this={input} bind:value aria-busy={loading} />'
    ),
    FocusHandler: empty,
    Icon: empty,
    IconCheck: {},
    IconSearch: {},
    Label: stub('label', '<script>export let label</script><span data-row={"#" + label} />'),
    ListView: load(resolve(ui, 'components/ListView.svelte')).default,
    Spinner: empty,
    checkAdaptiveMatching: () => compact,
    createFocusManager: () => ({}),
    deviceOptionsStore: {
      subscribe: (run: (value: unknown) => void) => {
        run({ isMobile: false })
        return () => {}
      }
    },
    resizeObserver: action,
    tooltip: action
  })
  modules.set(resolve(__dirname, '../plugin'), {
    default: {
      mixin: { Employee: 'employee' },
      string: {
        CategoryCurrentUser: 'me',
        Assigned: 'assigned',
        CategoryOther: 'other',
        AssigneeLoadFailed: 'load-failed',
        RetryAssigneeLoad: 'retry'
      }
    }
  })
  modules.set(resolve(__dirname, 'UserInfo.svelte'), {
    default: stub('user', '<script>export let value</script><span data-row={value._id} />')
  })

  AssigneePopup = load(resolve(__dirname, 'AssigneePopup.svelte')).default as PopupConstructor
}, 60000)

async function open (props: { selected?: Ref<Contact>, categories?: Category[] }): Promise<Popup> {
  const popup = new AssigneePopup({
    target: document.body,
    props: { selected: undefined, titleDeselect: undefined, ...props }
  })
  mounted = popup
  const close = jest.fn()
  const dismiss = jest.fn()
  popup.$on('close', (event) => close(event.detail?._id ?? event.detail))
  popup.$on('dismiss', dismiss)

  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await tick()
  }
  const input = (): HTMLInputElement => document.querySelector('input') as HTMLInputElement
  const rowsOf = (selector: string): string[] =>
    Array.from(document.querySelectorAll<HTMLElement>(selector), (it) => it.dataset.row ?? '')
  await settle()
  return {
    close,
    dismiss,
    settle,
    type: async (search) => {
      input().value = search
      input().dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
    },
    answer: async (people) => {
      const callback = query.mock.calls.at(-1)?.[2] as (result: Person[]) => void
      callback(people)
      await settle()
    },
    retry: async () => {
      const button = document.querySelector<HTMLButtonElement>('[data-action="retry"]') as HTMLButtonElement
      button.click()
      await settle()
    },
    press: async (code) => {
      input().dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }))
      await settle()
    },
    rows: () => rowsOf('[data-row]'),
    highlighted: () => rowsOf('.list-item.selection [data-row]')[0],
    loading: () => input().getAttribute('aria-busy') === 'true'
  }
}

/** Open the popup with everyone listed and all suggestions of the empty search loaded. */
async function openLoaded (group: ReturnType<typeof controlledGroup>, selected?: Ref<Contact>): Promise<Popup> {
  const popup = await open({ selected, categories: [group] })
  await popup.answer(everyone)
  for (const call of group.calls.splice(0)) {
    call.resolve([])
    await popup.settle()
  }
  // A run that was waiting for an earlier call may ask only now
  for (const call of group.calls.splice(0)) call.resolve([])
  await popup.settle()
  return popup
}

beforeEach(() => {
  handleError.mockClear()
  query.mockClear()
  findAll.mockReset()
  compact = false
  setCurrentEmployee('nobody' as Ref<Employee>)
  Element.prototype.scrollIntoView = jest.fn()
})

afterEach(() => {
  mounted?.$destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

describe('AssigneePopup search', () => {
  it('assigns a person of the current search when Enter is pressed before the suggestions are loaded', async () => {
    const group = controlledGroup('members')
    const popup = await openLoaded(group)
    await popup.type('bob')
    await popup.answer([bob])

    await popup.press('Enter')

    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it.each(['bob', 'bob smith'])('picks a match for "%s" before the query has answered', async (search) => {
    const popup = await openLoaded(controlledGroup('members'))
    await popup.type(search)

    await popup.press('Enter')

    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it('does nothing on Enter while the current search has no match yet', async () => {
    const popup = await openLoaded(controlledGroup('members'))
    await popup.type('zoe')

    await popup.press('Enter')
    expect(popup.close).not.toHaveBeenCalled()

    await popup.answer([person('zoe', 'Smith,Zoe')])
    await popup.press('Enter')
    expect(popup.close.mock.calls).toEqual([['zoe']])
  })

  it('still closes without a choice when the finished search found nobody', async () => {
    const popup = await open({ categories: [instantGroup('members', [])] })
    await popup.type('zoe')
    await popup.answer([])

    await popup.press('Enter')

    expect(popup.close).toHaveBeenCalledTimes(1)
    expect(popup.close.mock.calls[0][0] ?? undefined).toBeUndefined()
  })

  it('keeps the newest list when the suggestions of older searches arrive last', async () => {
    const group = controlledGroup('members')
    const popup = await openLoaded(group)
    for (const it of [anna, bob, carl]) {
      await popup.type(it._id)
      await popup.answer([it])
    }
    const [newest, ...older] = group.calls.reverse()

    newest.resolve([carl._id])
    await popup.settle()
    for (const call of older) call.resolve(call.refs)
    await popup.settle()

    expect(popup.rows()).toEqual(['#members', 'carl'])
    expect(popup.loading()).toBe(false)
    await popup.press('Enter')
    expect(popup.close.mock.calls).toEqual([['carl']])
  })

  it('does not keep a person in the suggestion group of an earlier search', async () => {
    const group = controlledGroup('members')
    const popup = await openLoaded(group)
    await popup.type('anna')
    await popup.answer([anna])
    for (const call of group.calls.splice(0)) call.resolve([anna._id])
    await popup.settle()
    expect(popup.rows()).toEqual(['#members', 'anna'])

    await popup.type('smith')
    await popup.answer(everyone)
    for (const call of group.calls.splice(0)) call.resolve([bob._id])
    await popup.settle()

    expect(popup.rows()).toEqual(['#members', 'bob', '#other', 'anna', 'carl', 'dora'])
  })
})

describe('AssigneePopup groups', () => {
  it('shows people at once and keeps the highlighted person when the suggestions follow', async () => {
    const group = controlledGroup('members')
    const popup = await open({ categories: [group] })
    await popup.answer(everyone)
    expect(popup.rows()).toEqual(['#other', 'anna', 'bob', 'carl', 'dora'])
    await new Promise((resolve) => setTimeout(resolve, 30)) // the list ignores faster highlight changes
    await popup.press('ArrowDown')
    expect(popup.highlighted()).toBe('bob')

    group.calls.at(-1)?.resolve([dora._id])
    await popup.settle()

    expect(popup.rows()).toEqual(['#members', 'dora', '#other', 'anna', 'bob', 'carl'])
    expect(popup.highlighted()).toBe('bob')
    await popup.press('Enter')
    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it('reports a failed group, treats it as empty and stops the spinner', async () => {
    const group = controlledGroup('members')
    const popup = await open({ categories: [group, instantGroup('leads', [carl._id])] })
    await popup.answer(everyone)
    expect(popup.loading()).toBe(true)
    const error = new Error('Not available')
    group.calls.at(-1)?.reject(error)
    await popup.settle()

    expect(handleError.mock.calls).toEqual([[error]])
    expect(popup.rows()).toEqual(['#leads', 'carl', '#other', 'anna', 'bob', 'dora'])
    expect(popup.loading()).toBe(false)
  })

  it('lists the current user and the assigned person first', async () => {
    setCurrentEmployee('dora' as Ref<Employee>)
    const popup = await open({ selected: carl._id, categories: [instantGroup('members', [bob._id, carl._id])] })
    await popup.answer(everyone)

    expect(popup.rows()).toEqual(['#me', 'dora', '#assigned', 'carl', '#members', 'bob', '#other', 'anna'])
  })

  it('leaves out an assigned person the search does not find', async () => {
    const popup = await openLoaded(controlledGroup('members'), carl._id)
    await popup.type('bob')
    await popup.answer([bob])

    expect(popup.rows()).toEqual(['#other', 'bob'])
  })

  it('clears the assignee when the assigned person is picked again', async () => {
    const popup = await open({ selected: carl._id, categories: [instantGroup('members', [])] })
    await popup.answer(everyone)
    expect(popup.highlighted()).toBe('carl')

    await popup.press('Enter')

    expect(popup.close.mock.calls).toEqual([[null]])
  })

  it('lists people without headers when there are no suggestion groups', async () => {
    const popup = await open({})
    await popup.answer(everyone)

    expect(popup.rows()).toEqual(['anna', 'bob', 'carl', 'dora'])
    expect(popup.loading()).toBe(false)
  })
})

describe('AssigneePopup rows', () => {
  const buttons = (): HTMLButtonElement[] =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('button.menu-item'))
  const buttonOf = (it: Person): HTMLButtonElement =>
    buttons().find((button) => button.querySelector(`[data-row="${it._id}"]`) !== null) as HTMLButtonElement
  const pointer = (target: HTMLElement, type: string): void => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true }))
  }

  it('assigns the person under the pointer when the suggestions arrive before the click', async () => {
    const group = controlledGroup('members')
    const popup = await open({ categories: [group] })
    await popup.answer(everyone)
    pointer(buttonOf(bob), 'pointermove')

    group.calls.at(-1)?.resolve([dora._id])
    await popup.settle()
    // The pointer has not moved, so it is still over the second row
    buttons()[1].click()
    await popup.settle()

    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it('groups the people again for the next search', async () => {
    const group = controlledGroup('members')
    const popup = await open({ categories: [group] })
    await popup.answer(everyone)
    pointer(buttonOf(bob), 'pointermove')
    await popup.type('smith')
    await popup.answer(everyone)

    for (const call of group.calls) call.resolve([dora._id])
    await popup.settle()

    expect(popup.rows()).toEqual(['#members', 'dora', '#other', 'anna', 'bob', 'carl'])
  })

  it('assigns nobody when the pressed person disappears before the button is released', async () => {
    const popup = await openLoaded(controlledGroup('members'))
    const pressed = buttonOf(bob)
    pointer(pressed, 'pointerdown')
    await popup.answer([anna, carl, dora])
    // A browser only reports a click when the button is released over the pressed element
    if (buttons()[1] === pressed) pressed.click()
    await popup.settle()

    expect(popup.close).not.toHaveBeenCalled()
  })

  it('assigns nobody when the focused person disappears while Space is held', async () => {
    const popup = await openLoaded(controlledGroup('members'))
    const focused = buttonOf(bob)
    focused.focus()
    focused.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }))
    await popup.answer([anna, carl, dora])
    // A browser clicks the button on release if it still has the focus
    if (document.activeElement === focused) focused.click()
    await popup.settle()

    expect(popup.close).not.toHaveBeenCalled()
  })

  it('keeps people selectable while a suggestion group never answers', async () => {
    const popup = await open({ categories: [controlledGroup('members')] })
    await popup.answer(everyone)

    buttonOf(bob).click()
    await popup.settle()

    expect(popup.close.mock.calls).toEqual([['bob']])
  })
})

describe('AssigneePopup combined query states', () => {
  it('clears a failed result for a pending new search and selects only its answer', async () => {
    const popup = await open({ categories: [instantGroup('members', [])] })
    await popup.answer(everyone)
    await popup.type('anna')
    await popup.answer(failedResult())
    expect(popup.rows()).toEqual(['#load-failed'])

    await popup.type('bob')
    expect(document.querySelector('[role="alert"]')).toBeNull()
    expect(popup.rows()).toEqual([])
    await popup.press('Enter')
    expect(popup.close).not.toHaveBeenCalled()

    await popup.answer([bob])
    expect(popup.rows()).toEqual(['#other', 'bob'])
    await popup.press('Enter')
    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it('keeps Enter disabled during retry and focuses the current search', async () => {
    const popup = await open({})
    await popup.type('bob')
    await popup.answer(failedResult())
    let resolveRetry!: (people: People) => void
    findAll.mockReturnValueOnce(
      new Promise<People>((resolve) => {
        resolveRetry = resolve
      })
    )

    await popup.retry()
    expect(document.activeElement).toBe(document.querySelector('input'))
    expect(document.querySelector('[role="alert"]')).toBeNull()
    await popup.press('Enter')
    expect(popup.close).not.toHaveBeenCalled()

    resolveRetry(Object.assign([bob], { total: 1 }))
    await popup.settle()
    expect(findAll.mock.calls[0][1].name.$like).toBe('%bob%')
    expect(popup.rows()).toEqual(['bob'])
    await popup.press('Enter')
    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it('ignores an old retry after a new search and selects the visible keyboard row', async () => {
    const popup = await open({ categories: [instantGroup('members', [])] })
    await popup.type('bob')
    await popup.answer(failedResult())
    let resolveRetry!: (people: People) => void
    findAll.mockReturnValueOnce(
      new Promise<People>((resolve) => {
        resolveRetry = resolve
      })
    )
    await popup.retry()

    await popup.type('anna')
    resolveRetry(Object.assign([bob], { total: 1 }))
    await popup.settle()
    expect(popup.rows()).toEqual([])

    await popup.answer([anna, bob])
    expect(popup.rows()).toEqual(['#other', 'anna', 'bob'])
    await popup.press('ArrowDown')
    expect(popup.highlighted()).toBe('bob')
    await popup.press('Enter')
    expect(popup.close.mock.calls).toEqual([['bob']])
  })

  it('dismisses the compact popup without changing the assignee', async () => {
    compact = true
    const popup = await open({ selected: carl._id })
    const cancel = document.querySelector<HTMLButtonElement>('[data-action="cancel"]') as HTMLButtonElement

    cancel.click()
    await popup.settle()

    expect(popup.dismiss).toHaveBeenCalledTimes(1)
    expect(popup.close).not.toHaveBeenCalled()
  })
})
