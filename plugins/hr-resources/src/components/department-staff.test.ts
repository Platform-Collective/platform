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

type DepartmentStaffConstructor = new (options: {
  target: HTMLElement
  props?: Record<string, unknown>
}) => MountedComponent

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)

function isComponent (value: unknown): value is DepartmentStaffConstructor {
  return typeof value === 'function'
}

/** Mounts the real component with stubs for its imports and returns the kind its settings button received. */
async function renderViewletSettingKind (): Promise<string | null | undefined> {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, `test-${name}.svelte`)).default
  const empty = stub('empty', '')
  modules.set('@hcengineering/contact', {})
  modules.set('@hcengineering/contact-resources', {})
  modules.set('@hcengineering/core', {})
  modules.set('@hcengineering/hr', {})
  modules.set('@hcengineering/presentation', {
    createQuery: () => ({ query: () => {}, unsubscribe: () => {} }),
    getClient: () => ({})
  })
  modules.set('@hcengineering/ui', {
    Button: empty,
    IconAdd: {},
    Label: empty,
    Scroller: empty,
    Section: stub('section', '<slot name="header" /><slot name="content" />'),
    eventToHTMLElement: (event: MouseEvent) => event.currentTarget,
    showPopup: () => {}
  })
  modules.set('@hcengineering/view', {})
  modules.set('@hcengineering/view-resources', {
    Table: empty,
    ViewletSelector: stub('selector', '<script>export let viewlet; export let preference; export let loading</script>'),
    ViewletSettingButton: stub(
      'setting',
      '<script>export let kind; export let viewlet; export let viewOptions</script><span data-kind={kind} />'
    )
  })
  modules.set(resolve(__dirname, '../plugin'), {
    default: {
      class: { Department: 'department' },
      mixin: { Staff: 'staff' },
      string: { AddEmployee: 'AddEmployee', AddMember: 'AddMember', Members: 'Members', NoMembers: 'NoMembers' },
      viewlet: { TableMember: 'TableMember' }
    }
  })
  modules.set(resolve(__dirname, '../utils'), { addMember: () => {} })

  const DepartmentStaff = load(resolve(__dirname, 'DepartmentStaff.svelte')).default
  if (!isComponent(DepartmentStaff)) {
    throw new Error('DepartmentStaff.svelte did not compile to a component')
  }
  const staff = new DepartmentStaff({ target: document.body })
  await runtime.tick()
  const kind = document.querySelector('[data-kind]')?.getAttribute('data-kind')
  staff.$destroy()
  return kind
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('the viewlet settings button of the department staff list uses the tertiary style', async () => {
  expect(await renderViewletSettingKind()).toBe('tertiary')
})
