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

interface TransformOperation {
  type: string
}

interface TransformConfig {
  attributeTransforms?: Record<string, { operations: TransformOperation[] }>
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => MountedComponent

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../packages/ui/src/__test__/svelte-component'
)

const { OperationType } = jest.requireActual<{ OperationType: Record<string, string> }>(
  '../../../../../plugins/export/src/types'
)

function isComponent (value: unknown): value is ComponentConstructor {
  return typeof value === 'function'
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('the organizations export only requests operations the export service implements', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, `test-${name}.svelte`)).default
  const empty = stub('empty', '')
  const exportConfigs: TransformConfig[] = []
  modules.set('test://exportConfigs', { exportConfigs })
  modules.set('@hcengineering/contact', {})
  modules.set('@hcengineering/core', { default: { string: { ModifiedDate: 'core:string:ModifiedDate' } } })
  modules.set('@hcengineering/export-resources', {
    ExportButton: stub(
      'export',
      `<script>import { exportConfigs } from 'test://exportConfigs'; export let config; exportConfigs.push(config)</script>`
    )
  })
  modules.set('@hcengineering/presentation', { createQuery: () => ({ query: () => {} }) })
  modules.set('@hcengineering/recruit', {})
  modules.set('@hcengineering/ui', {
    Breadcrumb: empty,
    Button: empty,
    Component: empty,
    Header: stub('header', '<slot name="beforeTitle" /><slot name="search" /><slot name="actions" />'),
    IconAdd: {},
    Loading: empty,
    SearchInput: stub('search', '<script>export let value</script>'),
    showPopup: () => {}
  })
  modules.set('@hcengineering/view', {
    default: { viewlet: { Table: 'view:viewlet:Table', List: 'view:viewlet:List' } }
  })
  modules.set('@hcengineering/view-resources', {
    FilterBar: empty,
    FilterButton: empty,
    ViewletSelector: stub('selector', '<script>export let loading; export let viewlet; export let preference</script>'),
    ViewletSettingButton: stub('setting', '<script>export let viewlet; export let viewOptions</script>')
  })
  modules.set(resolve(__dirname, '../../plugin'), {
    default: {
      class: { Applicant: 'recruit:class:Applicant', Vacancy: 'recruit:class:Vacancy' },
      component: { VacancyModifiedPresenter: 'recruit:component:VacancyModifiedPresenter' },
      icon: { Application: 'recruit:icon:Application', Vacancy: 'recruit:icon:Vacancy' },
      mixin: { VacancyList: 'recruit:mixin:VacancyList' },
      string: { Applications: 'recruit:string:Applications', Vacancies: 'recruit:string:Vacancies' }
    }
  })
  for (const component of [
    '../CreateOrganization.svelte',
    '../icons/Company.svelte',
    '../organizations/VacancyListApplicationsPopup.svelte',
    '../organizations/VacancyListCountPresenter.svelte',
    '../organizations/VacancyPopup.svelte'
  ]) {
    modules.set(resolve(__dirname, component), { default: empty })
  }

  // The real operations of the export service, as the component uses them.
  modules.set('@hcengineering/export', { OperationType })
  const supportedOperations = Object.values(OperationType)

  const Organizations = load(resolve(__dirname, '../Organizations.svelte')).default
  if (!isComponent(Organizations)) {
    throw new Error('Organizations.svelte did not compile to a component')
  }
  const organizations = new Organizations({ target: document.body })
  await runtime.tick()
  organizations.$destroy()

  expect(exportConfigs).toHaveLength(1)
  const operations = exportConfigs[0].attributeTransforms?.channels.operations ?? []
  expect(operations.length).toBeGreaterThan(0)
  for (const operation of operations) {
    expect(supportedOperations).toContain(operation.type)
  }
})
