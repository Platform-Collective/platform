/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve as resolvePath } from 'node:path'

interface MountedComponent {
  $destroy: () => void
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => MountedComponent

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)

function isComponent (value: unknown): value is ComponentConstructor {
  return typeof value === 'function'
}

function store<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const language = store('en')
const device = store({ docWidth: 1200, docHeight: 900 })
const OK = { severity: 0, code: '', params: {} }

class Status {
  severity: number
  code: string
  params: Record<string, unknown>

  constructor (severity: number, code: string, params: Record<string, unknown>) {
    this.severity = severity
    this.code = code
    this.params = params
  }
}

const strings = {
  ConnectingToServer: 'onboard:status:ConnectingToServer',
  FieldsDoNotMatch: 'onboard:status:FieldsDoNotMatch',
  RequiredField: 'onboard:status:RequiredField'
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('pressing enter in the onboarding form performs the action when the input is valid', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const stub = (name: string, source: string): unknown =>
    evaluate(source, resolvePath(__dirname, `test-${name}.svelte`)).default
  const empty = stub('empty', '')
  modules.set('@hcengineering/core', {
    // Mirrors reduceCalls: the operation is scheduled and the caller is not kept waiting.
    reduceCalls:
      (operation: (...args: unknown[]) => Promise<void>) =>
      async (...args: unknown[]) => {
        void operation(...args)
      }
  })
  modules.set('@hcengineering/platform', {
    OK,
    Severity: { OK: 0, INFO: 1, ERROR: 2 },
    Status,
    translate: async (label: string) => label
  })
  modules.set('@hcengineering/ui', {
    Button: empty,
    Label: empty,
    StylishEdit: stub('edit', '<script>export let value</script>'),
    deviceOptionsStore: device,
    themeStore: language
  })
  modules.set(resolvePath(__dirname, '../plugin'), { default: { status: strings } })
  modules.set(resolvePath(__dirname, 'BottomAction.svelte'), { default: empty })
  modules.set(resolvePath(__dirname, 'StatusControl.svelte'), { default: empty })

  const perform = jest.fn<Promise<void>, []>().mockResolvedValue(undefined)
  const Form = load(resolvePath(__dirname, 'Form.svelte')).default
  if (!isComponent(Form)) {
    throw new Error('Form.svelte did not compile to a component')
  }
  const form = new Form({
    target: document.body,
    props: {
      caption: 'onboard:string:Create',
      status: OK,
      fields: [{ name: 'title', i18n: 'onboard:string:Title' }],
      object: { title: 'Space' },
      action: { i18n: 'onboard:string:Create', func: perform }
    }
  })
  await runtime.tick()

  const element: HTMLElement | null = document.querySelector('form')
  expect(element).not.toBeNull()
  element?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  element?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await settle()
  expect(perform).toHaveBeenCalledTimes(1)
  form.$destroy()
})

test('a login info request hands the onboard auth page over to the login auth page', async () => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const empty = evaluate('', resolvePath(__dirname, 'test-empty.svelte')).default
  const logIn = jest.fn<Promise<void>, []>().mockResolvedValue(undefined)
  const goToLogin = jest.fn((_page: string) => {})
  modules.set('@hcengineering/login', {})
  modules.set('@hcengineering/login-resources', {
    getLoginInfoFromQuery: async () => ({ request: true }),
    isLoginInfoRequest: (info: { request?: boolean } | null) => info?.request === true,
    navigateToWorkspace: () => {}
  })
  modules.set('@hcengineering/ui', { Loading: empty })
  modules.set('@hcengineering/workbench', { logIn })
  modules.set(resolvePath(__dirname, '../utils'), { afterConfirm: async () => {}, goToLogin })

  const Auth = load(resolvePath(__dirname, 'Auth.svelte')).default
  if (!isComponent(Auth)) {
    throw new Error('Auth.svelte did not compile to a component')
  }
  const auth = new Auth({ target: document.body })
  await settle()

  expect(logIn).not.toHaveBeenCalled()
  expect(goToLogin).toHaveBeenCalledWith('auth')
  auth.$destroy()
})

test.each([
  { account: { account: 'account-uuid', name: 'Jane' }, subtitle: 'Jane' },
  { account: { account: 'account-uuid' }, subtitle: undefined }
])('the onboard user form uses only the account name as subtitle ($subtitle)', async ({ account, subtitle }) => {
  const runtime = componentRuntime()
  const { modules, evaluate, load } = runtime
  const subtitles: unknown[] = []
  modules.set('test://subtitles', { subtitles })
  modules.set('@hcengineering/login', {})
  modules.set('@hcengineering/login-resources', {
    changeUsername: async () => {},
    getAccountDisplayName: (info: { account: string, name?: string }) => info.name ?? info.account
  })
  modules.set('@hcengineering/platform', { OK, Severity: { OK: 0, INFO: 1, ERROR: 2 }, Status, unknownError: () => OK })
  modules.set(resolvePath(__dirname, '../plugin'), {
    default: {
      status: strings,
      string: {
        FillInProfile: 'onboard:string:FillInProfile',
        FirstName: 'onboard:string:FirstName',
        LastName: 'onboard:string:LastName',
        Next: 'onboard:string:Next',
        Skip: 'onboard:string:Skip'
      }
    }
  })
  modules.set(resolvePath(__dirname, 'Form.svelte'), {
    default: evaluate(
      `<script>import { subtitles } from 'test://subtitles'; export let subtitle; subtitles.push(subtitle)</script>`,
      resolvePath(__dirname, 'test-form.svelte')
    ).default
  })

  const OnboardUserForm = load(resolvePath(__dirname, 'OnboardUserForm.svelte')).default
  if (!isComponent(OnboardUserForm)) {
    throw new Error('OnboardUserForm.svelte did not compile to a component')
  }
  const form = new OnboardUserForm({ target: document.body, props: { account } })
  await runtime.tick()

  expect(subtitles).toEqual([subtitle])
  form.$destroy()
})
