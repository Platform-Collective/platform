/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

const { componentRuntime } = require('../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
    tick: () => Promise<void>
  }
}

interface MountedTable {
  $destroy: () => void
  $set: (props: Record<string, unknown>) => void
}

type TableConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedTable

function readable<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

interface Column {
  key: string
  displayProps?: { key?: string, columnWidth?: number }
}

describe('table presenter updates', () => {
  // Rows in database order, with the empty value first.
  const row = { _id: 'project-1', _class: 'class:Project', space: 'project-1' }
  const assignedRow = { _id: 'project-2', _class: 'class:Project', space: 'project-2', defaultAssignee: 'person' }

  function createTableFixture (): {
    Table: TableConstructor
    flush: () => Promise<void>
    queries: jest.Mock[]
    setTotal: (value: number) => void
  } {
    const runtime = componentRuntime()
    const empty = runtime.evaluate('<span />', resolve(__dirname, 'TableTestEmpty.svelte')).default
    const presenter = runtime.evaluate(
      `<script>
        export let object
        export let favoriteIds
      </script>
      <span class="favorite-state" data-project={object._id}>{favoriteIds.has(object._id) ? 'starred' : 'unstarred'}</span>`,
      resolve(__dirname, 'TableTestFavorite.svelte')
    ).default
    const Label = runtime.evaluate(
      '<script>export let label</script><span>{label}</span>',
      resolve(__dirname, 'TableTestLabel.svelte')
    ).default
    let total = 2
    const attribute = {
      key: '',
      label: 'Project',
      presenter,
      collectionAttr: false,
      attribute: undefined,
      displayProps: {}
    }

    runtime.modules.set('@hcengineering/core', {
      default: { class: { Space: 'class:Space' } },
      SortingOrder: { Ascending: 1, Descending: -1 },
      getObjectValue: (key: string, value: Record<string, unknown>) => (key === '' ? value : value[key]),
      mergeQueries: (_base: unknown, query: unknown) => query
    })
    runtime.modules.set('@hcengineering/notification', { default: { component: { NotificationPresenter: empty } } })
    const queries: jest.Mock[] = []
    runtime.modules.set('@hcengineering/presentation', {
      createQuery: () => {
        const query = jest.fn((_class, _query, callback) => {
          callback(Object.assign([row, assignedRow], { total }))
        })
        queries.push(query)
        return { query, unsubscribe: jest.fn() }
      },
      getClient: () => ({
        getHierarchy: () => ({ isDerived: () => false, as: (_value: unknown) => _value })
      }),
      reduceCalls: (fn: unknown) => fn,
      updateAttribute: jest.fn()
    })
    runtime.modules.set('@hcengineering/ui', {
      default: { string: { ShowMore: 'ShowMore' } },
      Button: Label,
      CheckBox: empty,
      Component: empty,
      Label,
      Loading: empty,
      Spinner: empty,
      lazyObserver: (_node: HTMLElement, onVisible: (value: boolean) => void) => {
        onVisible(true)
      },
      mouseAttractor: (fn: unknown) => fn,
      resizeObserver: () => undefined,
      themeStore: readable({ language: 'en' }),
      tooltip: () => undefined
    })
    runtime.modules.set('@hcengineering/view', {})
    runtime.modules.set('@hcengineering/contact', { default: { store: { Permissions: 'permissions' } } })
    runtime.modules.set('@hcengineering/platform', {
      getResource: async () => readable({}),
      translateCB: (_label: unknown, _params: unknown, _language: unknown, onTranslated: (value: string) => void) => {
        onTranslated('Resize')
      }
    })
    runtime.modules.set('fast-equals', { deepEqual: Object.is })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/plugin'), {
      default: { string: { Total: 'Total', Shown: 'Shown' } }
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/utils'), {
      buildConfigAssociation: () => undefined,
      buildConfigLookup: () => ({}),
      buildModel: async ({ keys }: { keys: Array<Column | string> }) =>
        keys.map((key) => ({ ...attribute, ...(typeof key === 'string' ? { key } : key) })),
      restrictionStore: readable({ readonly: false })
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/viewOptions'), {
      getResultOptions: async (options: unknown) => options,
      getResultQuery: async (_hierarchy: unknown, query: unknown) => query
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/actions'), { showMenu: jest.fn() })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/components/icons/UpDown.svelte'), {
      default: empty
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/visibilityTester'), {
      canEditSpace: async () => true
    })
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/permissions'), {
      canChangeAttribute: () => true
    })
    runtime.modules.set(
      resolve(__dirname, '../../../../view-resources/src/table-sorting'),
      jest.requireActual('../../../../view-resources/src/table-sorting')
    )
    runtime.modules.set(resolve(__dirname, '../../../../view-resources/src/table-presenter'), {
      joinTablePresenterProps: (
        _attribute: unknown,
        object: unknown,
        _readonly: unknown,
        _editable: unknown,
        presenterProps: Record<string, unknown>
      ) => ({ object, ...presenterProps })
    })

    const tableFilename = resolve(__dirname, '../../../../view-resources/src/components/Table.svelte')
    const Table = runtime.load(tableFilename).default as TableConstructor
    const flush = async (): Promise<void> => {
      for (let index = 0; index < 5; index++) await Promise.resolve()
      await runtime.tick()
    }

    const setTotal = (value: number): void => {
      total = value
    }

    return { Table, flush, queries, setTotal }
  }

  it('updates star and unstar props without changing the rows', async () => {
    const { Table, flush, queries, setTotal } = createTableFixture()
    const target = document.createElement('div')
    document.body.append(target)
    const component = new Table({
      target,
      props: {
        _class: 'class:Project',
        query: {},
        config: [''],
        passRowObject: true,
        readOnlyCells: true,
        presenterProps: { favoriteIds: new Set() }
      }
    })

    try {
      await flush()
      expect(target.querySelector('.favorite-state')?.textContent).toBe('unstarred')

      component.$set({ presenterProps: { favoriteIds: new Set([row._id]) } })
      await flush()
      expect(target.querySelector('.favorite-state')?.textContent).toBe('starred')

      component.$set({ presenterProps: { favoriteIds: new Set() } })
      await flush()
      expect(target.querySelector('.favorite-state')?.textContent).toBe('unstarred')

      const queryTarget = document.createElement('div')
      document.body.append(queryTarget)
      const queryTable = new Table({
        target: queryTarget,
        props: {
          _class: 'class:Project',
          query: {},
          config: [''],
          passRowObject: true,
          presenterProps: { favoriteIds: new Set() },
          getServerSortKey: (key: string) => (key === 'members' ? 'members.length' : key),
          viewOptions: { orderBy: ['members', -1] }
        }
      })
      try {
        await flush()
        expect(queries[3]).toHaveBeenCalledWith(
          'class:Project',
          {},
          expect.any(Function),
          expect.objectContaining({ sort: { 'members.length': -1 } })
        )
      } finally {
        queryTable.$destroy()
        queryTarget.remove()
      }

      const sortedTarget = document.createElement('div')
      document.body.append(sortedTarget)
      const sortedTable = new Table({
        target: sortedTarget,
        props: {
          _class: 'class:Project',
          query: {},
          config: [''],
          passRowObject: true,
          presenterProps: { favoriteIds: new Set() },
          sortsEmptyLast: (key: string) => key === 'defaultAssignee',
          viewOptions: { orderBy: ['defaultAssignee', -1] }
        }
      })
      try {
        await flush()
        const order = Array.from(sortedTarget.querySelectorAll<HTMLElement>('.favorite-state'))
        expect(order.map((element) => element.dataset.project)).toEqual([assignedRow._id, row._id])
        // The page has to cover all rows, otherwise it could consist of empty values only.
        expect(queries[6].mock.calls[0][3].limit).toBeUndefined()
      } finally {
        sortedTable.$destroy()
        sortedTarget.remove()
      }

      const footerText = async (props: Record<string, unknown>, rowTotal: number): Promise<string | undefined> => {
        setTotal(rowTotal)
        const footerTarget = document.createElement('div')
        document.body.append(footerTarget)
        const footerTable = new Table({
          target: footerTarget,
          props: {
            _class: 'class:Project',
            query: {},
            config: [''],
            passRowObject: true,
            presenterProps: { favoriteIds: new Set() },
            showFooter: true,
            ...props
          }
        })
        try {
          await flush()
          return footerTarget.querySelector('.footer')?.textContent?.replace(/\s+/g, ' ').trim()
        } finally {
          footerTable.$destroy()
          footerTarget.remove()
        }
      }
      expect(await footerText({}, 2)).toBe('Total')
      expect(await footerText({}, 3)).toBe('Total Shown ShowMore')
      expect(await footerText({ showTotal: false }, 2)).toBeUndefined()
      expect(await footerText({ showTotal: false }, 3)).toBe('Shown ShowMore')

      const duplicateTarget = document.createElement('div')
      document.body.append(duplicateTarget)
      let duplicateTable: MountedTable | undefined
      try {
        expect(() => {
          duplicateTable = new Table({
            target: duplicateTarget,
            props: {
              _class: 'class:Project',
              query: {},
              config: ['', ''],
              passRowObject: true,
              readOnlyCells: true,
              presenterProps: { favoriteIds: new Set() }
            }
          })
        }).not.toThrow()
        await expect(flush()).resolves.toBeUndefined()
        expect(duplicateTarget.querySelectorAll('.favorite-state')).toHaveLength(4)
        duplicateTable?.$set({ presenterProps: { favoriteIds: new Set([row._id]) } })
        await flush()
        expect(
          Array.from(duplicateTarget.querySelectorAll('.favorite-state')).map((element) => element.textContent)
        ).toEqual(['starred', 'starred', 'unstarred', 'unstarred'])
      } finally {
        duplicateTable?.$destroy()
        duplicateTarget.remove()
      }
    } finally {
      component.$destroy()
      target.remove()
    }
  })

  it('reserves spare space for fixed widths as columns are hidden, shown and restored', async () => {
    const { Table, flush } = createTableFixture()
    const target = document.createElement('div')
    const project = { key: '', displayProps: { key: 'project', columnWidth: 249 } }
    const automatic = { ...project, displayProps: { ...project.displayProps, columnWidth: 0 } }
    const createdBy = { key: 'createdBy', displayProps: { columnWidth: 160 } }
    const members = { key: 'members', displayProps: { columnWidth: 144 } }
    const mount = (config: Column[], resizable = true): MountedTable =>
      new Table({
        target,
        props: { _class: 'class:Project', query: {}, config, resizable, presenterProps: { favoriteIds: new Set() } }
      })
    const checkFixedColumns = async (count: number): Promise<void> => {
      await flush()
      expect(target.querySelector<HTMLTableCellElement>('th[data-column-key="project"]')?.style.width).toBe('249px')
      expect(target.querySelector('colgroup > col:first-child')?.getAttribute('span')).toBe(String(count))
      expect(target.querySelectorAll('colgroup > col')).toHaveLength(2)
    }

    let component = mount([automatic, createdBy, members])
    try {
      await flush()
      expect(target.querySelector('colgroup')).toBeNull()

      component.$set({ config: [project, createdBy, members] })
      await checkFixedColumns(3)
      component.$set({ config: [project, members] })
      await checkFixedColumns(2)

      for (let reload = 0; reload < 2; reload++) {
        component.$destroy()
        component = mount([project, members])
        await checkFixedColumns(2)
      }

      component.$set({ config: [project, createdBy, members] })
      await checkFixedColumns(3)
      component.$set({ config: [automatic, createdBy, members] })
      await flush()
      expect(target.querySelector('colgroup')).toBeNull()

      component.$destroy()
      component = mount([project, createdBy, members], false)
      await flush()
      expect(target.querySelector('colgroup')).toBeNull()
    } finally {
      component.$destroy()
    }
  })
})
