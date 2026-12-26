/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface MountedComponent {
  $destroy: () => void
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface PopupProps {
  actions?: Array<{ action: (value: unknown, event: MouseEvent) => void }>
  name?: unknown
}

interface ShownPopup {
  component: unknown
  props: PopupProps
}

type ComponentConstructor = new (options: {
  target: HTMLElement
  props?: Record<string, unknown>
}) => MountedComponent

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)

function isComponent (value: unknown): value is ComponentConstructor {
  return typeof value === 'function'
}

async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('the HR application mapping presenter presents the default template as a project type', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const presenterProps: Array<Record<string, unknown>> = []
  modules.set('test://presenterProps', { presenterProps })
  modules.set('@hcengineering/bitrix', {})
  modules.set('@hcengineering/task', { default: { class: { ProjectType: 'task:class:ProjectType' } } })
  modules.set('@hcengineering/view-resources', {
    ObjectPresenter: evaluate(
      `<script>import { presenterProps } from 'test://presenterProps'; export let objectId; export let _class; presenterProps.push({ objectId, _class })</script>`,
      resolve(__dirname, 'test-presenter.svelte')
    ).default
  })

  const Presenter = load(resolve(__dirname, 'mappings/CreateHRApplicationPresenter.svelte')).default
  if (!isComponent(Presenter)) {
    throw new Error('CreateHRApplicationPresenter.svelte did not compile to a component')
  }
  const presenter = new Presenter({
    target: document.body,
    props: {
      mapping: { bitrixFields: {} },
      value: { operation: { kind: 'create', vacancyField: '', stateField: '', defaultTemplate: 'template-1' } }
    }
  })
  await runtime.tick()

  expect(presenterProps).toEqual([{ objectId: 'template-1', _class: 'task:class:ProjectType' }])
  presenter.$destroy()
})

test('a new bitrix enum is named after the field title when the field has no form label', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, `test-${name}.svelte`)).default
  const popups: ShownPopup[] = []
  modules.set('@hcengineering/bitrix', {})
  modules.set('@hcengineering/core', {
    default: { class: { Enum: 'core:class:Enum' } },
    DateRangeMode: { DATETIME: 0, DATE: 1 }
  })
  modules.set('@hcengineering/platform', { getEmbeddedLabel: (label: string) => label })
  modules.set('@hcengineering/presentation', {
    createQuery: () => ({ query: () => {} }),
    getClient: () => ({ findOne: async () => undefined })
  })
  modules.set('@hcengineering/setting-resources/src/plugin', {
    default: { component: { EditEnum: 'setting:component:EditEnum' } }
  })
  modules.set('@hcengineering/ui', {
    Button: stub('button', '<button on:click />'),
    DatePresenter: stub('empty', ''),
    EditBox: stub('edit', '<script>export let value</script>'),
    eventToHTMLElement: (event: MouseEvent) => event,
    getEventPositionElement: (event: MouseEvent) => event,
    Grid: stub('grid', '<slot />'),
    IconAdd: {},
    IconEdit: {},
    Menu: 'menu',
    showPopup: (component: unknown, props: PopupProps) => {
      popups.push({ component, props })
    }
  })
  modules.set(resolve(__dirname, 'EnumPopup.svelte'), { default: stub('enum', '') })

  const FieldLookup = load(resolve(__dirname, 'BitrixFieldLookup.svelte')).default
  if (!isComponent(FieldLookup)) {
    throw new Error('BitrixFieldLookup.svelte did not compile to a component')
  }
  const lookup = new FieldLookup({
    target: document.body,
    props: {
      mapping: { type: 'lead' },
      bitrixClient: { call: async () => ({ result: [] }) },
      fields: { UF_STATUS: { type: 'enumeration', title: 'Status' } }
    }
  })
  await runtime.tick()

  // The third button belongs to the enumeration field, after the two buttons loading values.
  document.querySelectorAll('button')[2]?.click()
  await settle()
  expect(popups).toHaveLength(1)
  popups[0]?.props.actions?.[0]?.action(null, new MouseEvent('click'))
  expect(popups).toHaveLength(2)
  expect(popups[1]?.props.name).toBe('Bitrix:Status')
  lookup.$destroy()
})

test('the HR mapping editor filters templates by vacancy descriptor', async () => {
  const { modules, evaluate, load, tick } = componentRuntime()
  const empty = evaluate('', resolve(__dirname, 'test-empty.svelte')).default
  const queries: unknown[] = []
  modules.set('test://templateQueries', { queries })
  modules.set('@hcengineering/bitrix', { getAllAttributes: () => new Map() })
  modules.set('@hcengineering/platform', { getEmbeddedLabel: (label: string) => label })
  modules.set('@hcengineering/presentation', {
    getClient: () => ({ getHierarchy: () => ({ getAllAttributes: () => new Map() }) }),
    InlineAttributeBarEditor: empty
  })
  modules.set('@hcengineering/recruit', {
    default: {
      class: { Applicant: 'applicant' },
      mixin: { Candidate: 'candidate' },
      descriptors: { VacancyType: 'vacancy-type' }
    }
  })
  modules.set('@hcengineering/task', { default: { class: { ProjectType: 'project-type' } } })
  modules.set('@hcengineering/ui', {
    Button: empty,
    DropdownLabels: evaluate(
      '<script>export let selected</script>',
      resolve(__dirname, 'test-dropdown.svelte')
    ).default,
    DropdownLabelsIntl: empty,
    IconAdd: {}
  })
  modules.set('@hcengineering/view-resources', {
    ObjectBox: evaluate(
      '<script>import { queries } from "test://templateQueries"; export let docQuery; export let value; queries.push(docQuery)</script>',
      resolve(__dirname, 'test-object-box.svelte')
    ).default
  })
  modules.set(resolve(__dirname, '../plugin'), { default: {} })

  const Editor = load(resolve(__dirname, 'mappings/CreateHRApplicationMapping.svelte')).default
  if (!isComponent(Editor)) {
    throw new Error('CreateHRApplicationMapping.svelte did not compile to a component')
  }

  let editor: MountedComponent | undefined
  try {
    expect(() => {
      editor = new Editor({
        target: document.body,
        props: {
          mapping: { bitrixFields: { STATE: {} } },
          field: { operation: { stateField: 'STATE' } },
          attribute: {}
        }
      })
    }).not.toThrow()
    await tick()
    expect(queries).toEqual([{ descriptor: 'vacancy-type' }])
  } finally {
    editor?.$destroy()
  }
})

test('the synchronization dialog uses regular number editors for period and limit', async () => {
  const { modules, evaluate, load, tick } = componentRuntime()
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, `test-${name}.svelte`)).default
  const empty = stub('empty', '')
  const kinds: unknown[] = []
  modules.set('test://numberEditorKinds', { kinds })
  modules.set('@hcengineering/bitrix', { defaultSyncPeriod: 2 })
  modules.set('@hcengineering/contact', { default: { space: { Contacts: 'contacts' } } })
  modules.set('@hcengineering/core', { default: { class: { Space: 'space' }, string: { Space: 'Space' } } })
  modules.set('@hcengineering/platform', { getEmbeddedLabel: (label: string) => label })
  modules.set('@hcengineering/presentation', {
    default: {},
    getClient: () => ({}),
    SpaceSelect: stub('space', '<script>export let value</script>')
  })
  modules.set('@hcengineering/ui', {
    Button: empty,
    CheckBox: stub('check-box', '<script>export let checked</script>'),
    Expandable: stub('expandable', '<slot name="tools" /><slot />'),
    Icon: empty,
    IconAdd: {},
    IconClose: {},
    Label: empty,
    DropdownLabels: stub('dropdown', '<script>export let selected</script>'),
    EditBox: empty
  })
  modules.set('@hcengineering/view-resources', {
    NumberEditor: stub(
      'number',
      '<script>import { kinds } from "test://numberEditorKinds"; export let kind; kinds.push(kind)</script>'
    )
  })
  modules.set(resolve(__dirname, '../plugin'), { default: { class: { EntityMapping: 'entity' } } })
  modules.set(resolve(__dirname, 'FieldMappingPresenter.svelte'), { default: empty })

  const Synchronizer = load(resolve(__dirname, 'FieldMappingSynchronizer.svelte')).default
  if (!isComponent(Synchronizer)) {
    throw new Error('FieldMappingSynchronizer.svelte did not compile to a component')
  }
  const synchronizer = new Synchronizer({
    target: document.body,
    props: { mapping: { _id: 'mapping', type: 'lead' }, bitrixClient: { call: async () => ({ result: [] }) } }
  })
  try {
    await tick()
    expect(kinds).toEqual(['regular', 'regular'])
  } finally {
    synchronizer.$destroy()
  }
})

test('the import client rejects when its queue drops an operation', async () => {
  const { modules, evaluate, load, tick } = componentRuntime()
  const empty = evaluate('', resolve(__dirname, 'test-empty.svelte')).default
  const schedulers: Array<() => Promise<unknown>> = []
  modules.set('p-queue', {
    default: class {
      async add (): Promise<undefined> {
        return undefined
      }
    }
  })
  modules.set('@hcengineering/bitrix', {
    BitrixClient: class {
      constructor (_url: string, schedule: (operation: () => Promise<object>) => Promise<unknown>) {
        schedulers.push(async () => await schedule(async () => ({})))
      }
    }
  })
  modules.set('@hcengineering/platform', { getEmbeddedLabel: (label: string) => label })
  modules.set('@hcengineering/presentation', {
    Card: evaluate('<slot />', resolve(__dirname, 'test-card.svelte')).default,
    createQuery: () => ({
      query: (classId: string, _filter: unknown, receive: (docs: unknown[]) => void) => {
        receive(classId === 'integration' ? [{ value: 'https://example.com' }] : [])
      }
    })
  })
  modules.set('@hcengineering/setting', { default: { class: { Integration: 'integration' } } })
  modules.set('@hcengineering/ui', { Label: empty })
  modules.set(resolve(__dirname, '../plugin'), {
    default: { class: { EntityMapping: 'mapping', FieldMapping: 'field' }, integrationType: { Bitrix: 'bitrix' } }
  })
  modules.set(resolve(__dirname, 'FieldMappingSynchronizer.svelte'), { default: empty })

  const Import = load(resolve(__dirname, 'BitrixImport.svelte')).default
  if (!isComponent(Import)) {
    throw new Error('BitrixImport.svelte did not compile to a component')
  }
  const dialog = new Import({ target: document.body })
  try {
    await tick()
    expect(schedulers).toHaveLength(1)
    await expect(schedulers[0]()).rejects.toThrow('The bitrix queue dropped the operation')
  } finally {
    dialog.$destroy()
  }
})
