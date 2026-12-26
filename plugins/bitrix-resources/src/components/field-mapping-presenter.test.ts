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

type PresenterConstructor = new (options: {
  target: HTMLElement
  props?: Record<string, unknown>
}) => MountedComponent

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)

function isComponent (value: unknown): value is PresenterConstructor {
  return typeof value === 'function'
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('the field mapping presenter reports a missing attribute and is still created', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const stub = (source: string): unknown => evaluate(source, resolve(__dirname, 'stub.svelte')).default
  const empty = stub('')
  const missingAttribute = new Error('Attribute not found: lead.mixin.Company.name')
  const handleError = jest.fn((_error: Error) => {})
  modules.set('@hcengineering/analytics', { Analytics: { handleError } })
  modules.set('@hcengineering/bitrix', { MappingOperation: { CopyValue: 'copy-value' } })
  modules.set('@hcengineering/core', {})
  modules.set('@hcengineering/presentation', {
    getClient: () => ({
      getHierarchy: () => ({
        getAttribute: () => {
          throw missingAttribute
        }
      })
    })
  })
  modules.set('@hcengineering/ui', { Button: empty, Icon: empty, IconArrowLeft: {}, Label: empty })
  for (const presenter of [
    'CopyMappingPresenter',
    'CreateHRApplicationPresenter',
    'CreateChannelMappingPresenter',
    'CreateTagMappingPresenter',
    'DownloadAttachmentPresenter',
    'FindReferencePresenter'
  ]) {
    modules.set(resolve(__dirname, `mappings/${presenter}.svelte`), { default: empty })
  }

  const FieldMappingPresenter = load(resolve(__dirname, 'FieldMappingPresenter.svelte')).default
  if (!isComponent(FieldMappingPresenter)) {
    throw new Error('FieldMappingPresenter.svelte did not compile to a component')
  }

  let presenter: MountedComponent | undefined
  expect(() => {
    presenter = new FieldMappingPresenter({
      target: document.body,
      props: {
        mapping: { bitrixFields: {} },
        value: { ofClass: 'lead.mixin.Company', attributeName: 'name', operation: { kind: 'copy-value' } }
      }
    })
  }).not.toThrow()
  await runtime.tick()
  expect(handleError).toHaveBeenCalledWith(missingAttribute)
  presenter?.$destroy()
})
