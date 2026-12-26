/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import type { BuildModelKey, Viewlet, ViewletPreference } from '@hcengineering/view'
import type { AnyComponent } from '@hcengineering/ui'
import { deepEqual } from 'fast-equals'

const { componentRuntime } = require('../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
    tick: () => Promise<void>
  }
}

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

type Column = string | BuildModelKey

function readable<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

async function flush (runtime: ReturnType<typeof componentRuntime>): Promise<void> {
  for (let index = 0; index < 6; index++) await Promise.resolve()
  await runtime.tick()
}

describe('table column preference writes', () => {
  it('does not write on open and serializes a user resize for older clients', async () => {
    const runtime = componentRuntime()
    const empty = runtime.evaluate('<span />', resolve(__dirname, 'TablePreferenceEmpty.svelte')).default
    const Scroller = runtime.evaluate('<slot />', resolve(__dirname, 'TablePreferenceScroller.svelte')).default
    const state = { resize: false }
    runtime.modules.set('test-resize-state', { state })
    const projectPresenter = 'project-presenter' as AnyComponent
    const Table = runtime.evaluate(
      `<script>
        import { createEventDispatcher, onMount } from 'svelte'
        import { state } from 'test-resize-state'
        const dispatch = createEventDispatcher()
        onMount(() => {
          if (state.resize) dispatch('column-resize', { id: 'project', width: 280 })
        })
      </script>`,
      resolve(__dirname, 'TablePreferenceTable.svelte')
    ).default
    const findOne = jest.fn()
    const update = jest.fn(async () => {})
    const client = { findOne, update }
    const legacy: BuildModelKey = { key: '', displayProps: { columnWidth: 240 } }
    const preference = {
      _id: 'preference-1',
      attachedTo: 'viewlet-1',
      config: [legacy]
    } as unknown as ViewletPreference
    const viewlet = {
      _id: 'viewlet-1',
      config: [{ key: '', presenter: projectPresenter, displayProps: { key: 'project', columnWidth: 0 } }]
    } as unknown as Viewlet
    findOne.mockResolvedValue(preference)

    runtime.modules.set('fast-equals', { deepEqual })
    runtime.modules.set('@hcengineering/core', {
      default: { space: { Workspace: 'space:Workspace' } },
      generateId: () => 'context-1',
      SortingOrder: { Ascending: 1, Descending: -1 }
    })
    runtime.modules.set('@hcengineering/presentation', { ActionContext: empty, getClient: () => client })
    runtime.modules.set('@hcengineering/ui', { Scroller, tableSP: {} })
    runtime.modules.set('@hcengineering/view', {
      default: { class: { ViewletPreference: 'class:ViewletPreference' } }
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/column-settings'), {
      resolveColumnConfig: (
        _config: Column[],
        _viewlet: Viewlet,
        selectedPreference: ViewletPreference,
        _defaults: Column[],
        policy: { normalize: (config: Column[]) => Column[] }
      ) => policy.normalize(selectedPreference.config),
      resizeColumn: (config: Column[], id: string, width: number): Column[] =>
        config.map((entry) =>
          typeof entry !== 'string' && (entry.displayProps?.key ?? entry.key) === id
            ? { ...entry, displayProps: { ...entry.displayProps, columnWidth: width } }
            : entry
        )
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/selection'), {
      focusStore: readable({}),
      ListSelectionProvider: jest.fn().mockImplementation(() => ({
        selection: readable(undefined),
        current: () => undefined,
        update: jest.fn(),
        updateFocus: jest.fn(),
        updateSelection: jest.fn()
      })),
      SelectDirection: {}
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/viewletContextStore'), {
      ViewletContextStore: jest.fn().mockImplementation((contexts: unknown[]) => ({ contexts })),
      viewletContextStore: { update: jest.fn() }
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/viewOptions'), { setViewOptions: jest.fn() })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/utils'), {})
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/components/Table.svelte'), {
      default: Table
    })

    const browserFilename = resolve(__dirname, '../../../../view-resources/src/components/TableBrowser.svelte')
    const TableBrowser = runtime.load(browserFilename).default as ComponentConstructor
    const target = document.createElement('div')
    document.body.append(target)
    const policy = {
      getId: (column: Column): string =>
        typeof column === 'string' ? column : (column.displayProps?.key ?? column.key),
      normalize: (config: Column[]): Column[] =>
        config.map((entry) =>
          typeof entry !== 'string' && entry.key === ''
            ? { ...entry, presenter: projectPresenter, displayProps: { ...entry.displayProps, key: 'project' } }
            : entry
        ),
      serialize: (config: Column[]): Column[] =>
        config.map((entry) => {
          if (typeof entry === 'string' || entry.key !== '') return entry
          const displayProps = { ...entry.displayProps }
          delete displayProps.key
          return { key: '', displayProps }
        })
    }
    const component = new TableBrowser({
      target,
      props: {
        _class: 'class:Project',
        query: {},
        config: preference.config,
        viewlet,
        preference,
        resizable: true,
        columnPreferencePolicy: policy
      }
    })

    try {
      await flush(runtime)
      expect(findOne).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()

      state.resize = true
      const resizedTarget = document.createElement('div')
      document.body.append(resizedTarget)
      const resized = new TableBrowser({
        target: resizedTarget,
        props: {
          _class: 'class:Project',
          query: {},
          config: preference.config,
          viewlet,
          preference,
          resizable: true,
          columnPreferencePolicy: policy
        }
      })
      try {
        await flush(runtime)
        expect(update).toHaveBeenCalledTimes(1)
        expect(update).toHaveBeenCalledWith(preference, {
          config: [{ key: '', displayProps: { columnWidth: 280 } }]
        })
      } finally {
        resized.$destroy()
        resizedTarget.remove()
      }
    } finally {
      component.$destroy()
      target.remove()
    }
  })
})
