/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => {
  $destroy: () => void
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../packages/ui/src/__test__/svelte-component'
)

function isComponent (value: unknown): value is ComponentConstructor {
  return typeof value === 'function'
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('a new recruit review is created for the current user as a time blocking event', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolve(__dirname, `test-${name}.svelte`)).default
  const empty = stub('empty', '')
  const cards: Array<{ okAction: () => Promise<void> }> = []
  const collections: Array<Record<string, unknown>> = []
  modules.set('test://cards', { cards })
  modules.set('test://collections', { collections })
  modules.set('@hcengineering/analytics', { Analytics: { handleEvent: () => {} } })
  modules.set('@hcengineering/calendar', { default: { string: {} }, AccessLevel: { Reader: 'reader' } })
  modules.set('@hcengineering/contact', {
    default: {
      class: { Organization: 'contact:class:Organization', Person: 'contact:class:Person' },
      component: {},
      string: {}
    },
    getCurrentEmployee: () => 'employee-1'
  })
  modules.set('@hcengineering/contact-resources', { UserBox: empty, UserBoxList: empty })
  modules.set('@hcengineering/core', {
    default: { class: { Sequence: 'core:class:Sequence' }, space: { Workspace: 'core:space:Workspace' } },
    getCurrentAccount: () => ({ primarySocialId: 'social-1' }),
    generateId: () => 'review-id'
  })
  modules.set('@hcengineering/platform', {
    OK: { severity: 0, code: '', params: {} },
    Severity: { OK: 0 },
    getResource: async () => async () => ({ severity: 0, code: '', params: {} })
  })
  modules.set('@hcengineering/presentation', {
    Card: stub(
      'card',
      `<script>import { cards } from 'test://cards'; export let okAction; cards.push({ okAction })</script>`
    ),
    getClient: () => ({
      addCollection: (
        _class: unknown,
        _space: unknown,
        _attachedTo: unknown,
        _attachedToClass: unknown,
        _collection: unknown,
        data: Record<string, unknown>
      ) => {
        collections.push(data)
        return 'review-1'
      },
      createMixin: async () => {},
      findOne: async () => ({ _id: 'person-1', _class: 'contact:class:Person', space: 'space-1' }),
      getHierarchy: () => ({ as: () => undefined, getClass: () => ({}), hasMixin: () => true }),
      update: async () => ({ object: { sequence: 3 } })
    })
  })
  modules.set('@hcengineering/recruit', { RecruitEvents: { ReviewCreated: 'recruit:reviewCreated' } })
  modules.set('@hcengineering/text', { EmptyMarkup: '' })
  modules.set('@hcengineering/text-editor-resources', {
    StyledTextArea: stub('area', '<script>export let content</script>')
  })
  modules.set('@hcengineering/ui', {
    DateRangePresenter: stub('date', '<script>export let value</script>'),
    EditBox: stub('edit', '<script>export let value</script>'),
    Status: empty
  })
  modules.set('@hcengineering/view', { default: { mixin: { ObjectValidator: 'validator' } } })
  modules.set('@hcengineering/view-resources', { ObjectSearchBox: stub('search', '<script>export let value</script>') })
  modules.set(resolve(__dirname, '../../plugin'), {
    default: {
      class: { Applicant: 'recruit:class:Applicant', Review: 'recruit:class:Review' },
      component: {},
      mixin: { Candidate: 'recruit:mixin:Candidate' },
      string: {}
    }
  })
  modules.set(resolve(__dirname, '../icons/Company.svelte'), { default: empty })

  const CreateReview = load(resolve(__dirname, '../review/CreateReview.svelte')).default
  if (!isComponent(CreateReview)) {
    throw new Error('CreateReview.svelte did not compile to a component')
  }
  const review = new CreateReview({ target: document.body, props: { candidate: 'person-1' } })
  await runtime.tick()
  expect(cards).toHaveLength(1)
  await cards[0].okAction()
  await runtime.tick()

  expect(collections).toHaveLength(1)
  expect(collections[0]).toMatchObject({ allDay: false, blockTime: true, user: 'social-1' })
  review.$destroy()
})
