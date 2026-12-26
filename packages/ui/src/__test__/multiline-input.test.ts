// SPDX-License-Identifier: EPL-2.0
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type * as MultilineInput from '../multiline-input'
import { componentRuntime, type ComponentConstructor, type MountedComponent } from './svelte-component'

const src = resolve(__dirname, '..')

describe('native multiline input', () => {
  let component: MountedComponent
  let runtime: ReturnType<typeof componentRuntime>
  const showStatus = jest.fn()

  beforeEach(() => {
    runtime = componentRuntime()
    showStatus.mockClear()
    runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn(), handleEvent: jest.fn() } })
    runtime.modules.set('@hcengineering/platform', {
      setPlatformStatus: showStatus,
      unknownError: (error: unknown) => error,
      translateCB: (_key: unknown, _params: unknown, _language: unknown, onTranslate: (s: string) => void) => {
        onTranslate('Type here')
      }
    })
    runtime.modules.set('@hcengineering/theme', {
      themeStore: {
        subscribe: (fn: (v: unknown) => void) => {
          fn({ language: 'en' })
          return () => {}
        }
      }
    })
    runtime.modules.set(resolve(src, 'plugin'), { default: { string: { EditBoxPlaceholder: '', Save: '' } } })
    runtime.modules.set(resolve(src, 'focus'), { registerFocus: () => ({ idx: 0 }) })
    runtime.modules.set(resolve(src, 'resize'), { resizeObserver: () => ({ destroy: () => {} }) })
    runtime.modules.set(resolve(src, 'utils'), {
      floorFractionDigits: (v: number) => v,
      DelayedCaller: class {
        call (fn: () => void): void {
          fn()
        }
      }
    })
    runtime.modules.set(src, { default: { string: { Ok: '' } } })
    const slot = runtime.evaluate('<slot/>', resolve(src, 'components/Slot.svelte')).default
    for (const name of ['Header', 'Scroller']) {
      runtime.modules.set(resolve(src, `components/${name}.svelte`), { default: slot })
    }
    const empty = runtime.evaluate('', resolve(src, 'components/Empty.svelte')).default
    for (const name of ['Label', 'Button', 'ButtonBase', 'ActionIcon', 'icons/Close']) {
      runtime.modules.set(resolve(src, `components/${name}.svelte`), { default: empty })
    }
  })

  afterEach(() => {
    component?.$destroy()
    document.body.innerHTML = ''
  })

  function getActions (): typeof MultilineInput {
    return runtime.load(resolve(src, 'multiline-input.ts')) as unknown as typeof MultilineInput
  }

  function mount (name = 'TextArea', props: Record<string, unknown> = {}): HTMLTextAreaElement {
    const C = runtime.load(resolve(src, `components/${name}.svelte`)).default as ComponentConstructor
    component = new C({ target: document.body, props: { value: 'AlphaBeta', ...props } })
    const input = document.querySelector('textarea') as HTMLTextAreaElement
    input.setSelectionRange(5, 5)
    return input
  }

  function key (input: HTMLTextAreaElement, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
    input.dispatchEvent(event)
    return event
  }

  it('replaces the selection with paragraph spacing and updates the binding', async () => {
    const input = mount()
    input.setSelectionRange(5, 9)
    const changed = jest.fn()
    input.addEventListener('input', changed)
    expect(key(input).defaultPrevented).toBe(true)
    await runtime.tick()
    expect(input.value).toBe('Alpha\n\n')
    expect(input.selectionStart).toBe(7)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('inserts only one newline for Shift+Enter', () => {
    const input = mount()
    key(input, { shiftKey: true })
    expect(input.value).toBe('Alpha\nBeta')
  })

  it.each([
    ['insertLineBreak', 'Alpha\nBeta'],
    ['insertParagraph', 'Alpha\n\nBeta']
  ])('preserves the soft keyboard beforeinput type %s', (inputType, expected) => {
    const input = mount()
    const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(input.value).toBe(expected)
  })

  it.each(['insertParagraph', 'insertLineBreak'])('keeps wrapped titles on one logical line for %s', (inputType) => {
    const input = mount('EditBox', { format: 'text-multiline', allowNewlines: false })
    const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(input.value).toBe('AlphaBeta')
  })

  it('preserves IME confirmation and consumes submit modifiers', () => {
    const input = mount()
    expect(key(input, { isComposing: true }).defaultPrevented).toBe(false)
    expect(key(input, { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(key(input, { metaKey: true }).defaultPrevented).toBe(true)
    expect(input.value).toBe('AlphaBeta')
  })

  it('consumes unowned native submit keys without inserting a newline', () => {
    const input = mount()
    expect(key(input, { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(key(input, { metaKey: true }).defaultPrevented).toBe(true)
    expect(input.value).toBe('AlphaBeta')
  })

  it('does not publish a new survey question until its multiline field changes', async () => {
    const input = mount('EditBox', { format: 'text-multiline', value: '' })
    const addQuestion = jest.fn()
    component.$on('change', () => addQuestion(input.value))

    input.focus()
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(addQuestion).not.toHaveBeenCalled()

    input.value = 'A question'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    key(input, { ctrlKey: true })
    await runtime.tick()
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(addQuestion).toHaveBeenCalledTimes(1)
    expect(addQuestion).toHaveBeenCalledWith('A question')
  })

  it('does not request adding a survey question when a placeholder edit is discarded', async () => {
    const surveySrc = resolve(src, '../../../plugins/survey-resources/src')
    const EditBox = runtime.load(resolve(src, 'components/EditBox.svelte')).default
    const empty = runtime.modules.get(resolve(src, 'components/Label.svelte')) as { default: unknown }
    runtime.modules.set('@hcengineering/ui', { EditBox, ButtonIcon: empty.default })
    runtime.modules.set('@hcengineering/survey', { QuestionKind: { STRING: 'string' } })
    runtime.modules.set('fast-equals', {
      deepEqual: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    })
    runtime.modules.set(resolve(surveySrc, 'plugin'), { default: { string: {}, icon: {} } })
    const Question = runtime.load(resolve(surveySrc, 'components/EditQuestion.svelte')).default as ComponentConstructor
    component = new Question({
      target: document.body,
      props: { question: { name: '', kind: 'string' }, isNewQuestion: true }
    })
    const enqueueAppend = jest.fn()
    component.$on('change', enqueueAppend)
    const input = document.querySelector('textarea') as HTMLTextAreaElement
    input.focus()
    for (const value of [' ', '']) {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await runtime.tick()
    }
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(enqueueAppend).not.toHaveBeenCalled()
  })

  it('publishes a cleared question after the same focused field is promoted to an existing row', async () => {
    const save = jest.fn()
    const C = runtime.evaluate(
      `<script>
        import EditBox from "./EditBox.svelte"
        import { onEditorSubmit } from "../multiline-input"
        export let save
        let value = ""
        let published
        $: if (published === undefined && value !== "") published = value
      </script>
      <div use:onEditorSubmit={() => save(published)}>
        <EditBox format="text-multiline" bind:value on:change={() => { published = value }} />
      </div>`,
      resolve(src, 'components/SurveyQuestionFixture.svelte')
    ).default as ComponentConstructor
    component = new C({ target: document.body, props: { save } })
    const input = document.querySelector('textarea') as HTMLTextAreaElement
    input.focus()
    input.value = 'A'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await runtime.tick()
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(save).toHaveBeenCalledWith('')
  })

  it('delegates a native field to its save owner once', async () => {
    const input = mount()
    const save = jest.fn()
    const owner = getActions().onEditorSubmit(document.body, save)
    try {
      expect(key(input, { ctrlKey: true }).defaultPrevented).toBe(true)
      await runtime.tick()
      expect(save).toHaveBeenCalledTimes(1)
      expect(input.value).toBe('AlphaBeta')
    } finally {
      owner.destroy()
    }
  })

  it('flushes a native change binding before requesting the enclosing save', async () => {
    const save = jest.fn()
    const C = runtime.evaluate(
      `<script>
        import EditBox from "./EditBox.svelte"
        import { onEditorSubmit } from "../multiline-input"
        export let save
        let value = "AlphaBeta"
      </script>
      <div use:onEditorSubmit={() => save(value)}>
        <EditBox format="text-multiline" bind:value />
      </div>`,
      resolve(src, 'components/EditBoxSaveFixture.svelte')
    ).default as ComponentConstructor
    component = new C({ target: document.body, props: { save } })
    const input = document.querySelector('textarea') as HTMLTextAreaElement
    input.value = 'Updated draft'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('Updated draft')
  })

  it('prefers an explicit field save callback over its enclosing owner', async () => {
    const local = jest.fn()
    const input = mount('TextArea', { onSubmit: local })
    const outer = jest.fn()
    const owner = getActions().onEditorSubmit(document.body, outer)
    try {
      key(input, { metaKey: true })
      await runtime.tick()
      expect(local).toHaveBeenCalledTimes(1)
      expect(outer).not.toHaveBeenCalled()
    } finally {
      owner.destroy()
    }
  })

  it('publishes a native change before invoking a local field callback', async () => {
    let published = ''
    let saved = ''
    const input = mount('TextArea', {
      onSubmit: () => {
        saved = published
      }
    })
    component.$on('change', () => {
      published = input.value
    })
    input.focus()
    input.value = 'Updated draft'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(saved).toBe('Updated draft')
  })

  it('TextAreaEditor submits once with Ctrl+Enter and preserves ordinary Enter', async () => {
    const input = mount('TextAreaEditor')
    const submit = jest.fn()
    component.$on('submit', submit)
    key(input)
    expect(submit).not.toHaveBeenCalled()
    key(input, { ctrlKey: true })
    await runtime.tick()
    expect(submit).toHaveBeenCalledTimes(1)
  })
  it('never submits while the wrapper composition lifecycle is active', () => {
    const input = mount('TextAreaEditor')
    const submit = jest.fn()
    component.$on('submit', submit)
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    const event = key(input, { ctrlKey: true })
    expect(event.defaultPrevented).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })
  it('EditBox uses paragraph spacing only for actual multiline fields', () => {
    const input = mount('EditBox', { format: 'text-multiline' })
    key(input)
    expect(input.value).toBe('Alpha\n\nBeta')
  })

  it('lets an EditBox owner reserve Enter for a wrapping single-line field', () => {
    const input = mount('EditBox', { format: 'text-multiline' })
    component.$on('keydown', (event) => {
      if ((event as unknown as KeyboardEvent).key === 'Enter') event.preventDefault()
    })
    expect(key(input).defaultPrevented).toBe(true)
    expect(input.value).toBe('AlphaBeta')
  })

  it('keeps EditBox IME confirmation away from a wrapping single-line owner', () => {
    const input = mount('EditBox', { format: 'text-multiline' })
    const owner = jest.fn()
    component.$on('keydown', owner)
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    key(input)
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    key(input, { keyCode: 229 })
    expect(owner).not.toHaveBeenCalled()
    expect(input.value).toBe('AlphaBeta')
  })

  it('keeps non-Enter EditBox navigation available during composition', () => {
    const input = mount('EditBox', { format: 'text-multiline' })
    const owner = jest.fn()
    component.$on('keydown', owner)
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(owner).toHaveBeenCalledTimes(1)
  })

  it('Modal owns Ctrl+Enter and delegated editor saves exactly once', async () => {
    const action = jest.fn()
    const C = runtime.evaluate(
      '<script>import Modal from "./Modal.svelte"; export let okAction;</script><Modal type="type-popup" canSave={true} {okAction}><textarea/></Modal>',
      resolve(src, 'components/ModalFixture.svelte')
    ).default as ComponentConstructor
    component = new C({ target: document.body, props: { okAction: action } })
    const input = document.querySelector('textarea') as HTMLTextAreaElement
    key(input, { ctrlKey: true })
    expect(action).toHaveBeenCalledTimes(1)
    await runtime.tick()
    await Promise.resolve()
    input.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
    expect(action).toHaveBeenCalledTimes(2)
  })
  it('leaves save requests in ownerless component Modals available to the field', () => {
    const C = runtime.evaluate(
      '<script>import Modal from "./Modal.svelte";</script><Modal type="type-component"><textarea/></Modal>',
      resolve(src, 'components/OwnerlessModalFixture.svelte')
    ).default as ComponentConstructor
    component = new C({ target: document.body })
    const input = document.querySelector('textarea') as HTMLTextAreaElement
    const request = new Event('editor-submit', { bubbles: true, cancelable: true })
    input.dispatchEvent(request)
    expect(request.defaultPrevented).toBe(false)
    expect(key(input, { ctrlKey: true }).defaultPrevented).toBe(false)
  })

  it('keeps the to-do editor open after a failed transaction and allows retry', async () => {
    const directory = resolve(src, '../../../plugins/time-resources/src')
    const empty = runtime.evaluate('', resolve(src, 'components/EmptyChild.svelte')).default
    const slot = runtime.evaluate('<slot />', resolve(src, 'components/SaveDialogBody.svelte')).default
    const button = runtime.evaluate(
      '<script>export let label; export let disabled = false;</script><button {disabled} on:click>{label}</button>',
      resolve(src, 'components/DialogButton.svelte')
    ).default
    const commit = jest.fn().mockResolvedValueOnce({ result: false }).mockResolvedValueOnce({ result: true })
    const actions = existsSync(resolve(src, 'multiline-input.ts')) ? getActions() : {}
    runtime.modules.set('@hcengineering/ui', {
      ...actions,
      Button: button,
      EditBox: empty,
      Label: empty,
      Component: empty,
      Scroller: slot
    })
    runtime.modules.set('@hcengineering/calendar-resources', { EventReminders: empty, VisibilityEditor: empty })
    runtime.modules.set('@hcengineering/calendar-resources/src/plugin', {
      default: { class: { ExternalCalendar: 'calendar' }, string: {} }
    })
    runtime.modules.set('@hcengineering/calendar', {})
    runtime.modules.set('@hcengineering/contact', { getCurrentEmployee: () => 'employee' })
    runtime.modules.set('@hcengineering/core', {
      default: { string: { Space: 'Space' } },
      getCurrentAccount: () => ({ uuid: 'account', primarySocialId: 'social' }),
      SortingOrder: { Ascending: 1 }
    })
    runtime.modules.set('@hcengineering/presentation', {
      SpaceSelector: empty,
      createQuery: () => ({ query: () => {} }),
      getClient: () => ({
        apply: () => ({
          findOne: async () => undefined,
          addCollection: async () => 'todo-id',
          commit
        })
      })
    })
    runtime.modules.set('@hcengineering/tags', { default: { component: { DraftTagsEditor: empty } } })
    runtime.modules.set('@hcengineering/task', {
      default: { class: { Project: 'project' } },
      makeRank: () => 'rank'
    })
    runtime.modules.set('@hcengineering/text-editor-resources', { StyledTextBox: empty })
    runtime.modules.set('@hcengineering/time', {
      TimeEvents: { ToDoCreated: 'created' },
      ToDoPriority: { NoPriority: 0 }
    })
    runtime.modules.set('@hcengineering/tracker', {})
    runtime.modules.set(resolve(directory, 'issue-planning'), {})
    runtime.modules.set(resolve(directory, 'plugin'), {
      default: {
        class: { ToDo: 'todo' },
        space: { ToDos: 'todos' },
        ids: { NotAttached: 'none' },
        string: { AddToDo: 'Add to-do' }
      }
    })
    for (const name of ['DueDateEditor', 'PriorityEditor', 'Workslots']) {
      runtime.modules.set(resolve(directory, 'components', name + '.svelte'), { default: empty })
    }
    const C = runtime.load(resolve(directory, 'components/CreateToDoPopup.svelte')).default as ComponentConstructor
    component = new C({ target: document.body, props: { value: 'Plan work' } })
    const close = jest.fn()
    component.$on('close', close)
    const save = Array.from(document.querySelectorAll('button')).find((node) => node.textContent === 'Add to-do')
    if (save === undefined) throw new Error('The to-do save button did not render')
    save.click()
    await new Promise<void>((_resolve) => setTimeout(_resolve, 0))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
    expect(showStatus).toHaveBeenCalledWith(expect.any(Error))
    save.click()
    await new Promise<void>((_resolve) => setTimeout(_resolve, 0))
    expect(commit).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('claims one save while the nearest owner is pending', async () => {
    const node = document.createElement('div')
    let finish: () => void = () => {}
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const save = jest.fn<Promise<void>, []>().mockReturnValue(pending)
    const action = getActions().onEditorSubmit(node, save)
    try {
      node.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
      node.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
      expect(save).toHaveBeenCalledTimes(1)
      finish()
      await pending
      await Promise.resolve()
      node.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
      expect(save).toHaveBeenCalledTimes(2)
    } finally {
      action.destroy()
    }
  })
  it('reports a rejected save and permits a second request', async () => {
    const node = document.createElement('div')
    const failure = new Error('Save failed')
    const save = jest.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined)
    const action = getActions().onEditorSubmit(node, save)
    try {
      node.dispatchEvent(new Event('editor-submit', { cancelable: true }))
      await runtime.tick()
      await Promise.resolve()
      expect(showStatus).toHaveBeenCalledWith(failure)
      node.dispatchEvent(new Event('editor-submit', { cancelable: true }))
      expect(save).toHaveBeenCalledTimes(2)
    } finally {
      action.destroy()
    }
  })

  for (const first of ['button', 'shortcut']) {
    it(`shares pending state between ${first} and the other save trigger`, async () => {
      const node = document.createElement('div')
      let finish: () => void = () => {}
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      const persist = jest.fn<Promise<void>, []>().mockReturnValue(pending)
      const save = getActions().guardSubmit(persist)
      const action = getActions().onEditorSubmit(node, save)
      try {
        if (first === 'button') {
          void save()
          node.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
        } else {
          node.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
          void save()
        }
        expect(persist).toHaveBeenCalledTimes(1)
      } finally {
        finish()
        await pending
        await Promise.resolve()
        action.destroy()
      }
    })
  }
})
