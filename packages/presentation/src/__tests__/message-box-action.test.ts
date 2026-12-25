/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')

function mountMessageBox (action?: () => Promise<void>): {
  close: jest.Mock
  handleError: jest.Mock
  ok: HTMLButtonElement
  cancel: HTMLButtonElement
  alert: () => HTMLElement | null
  destroy: () => void
  settle: () => Promise<void>
} {
  const runtime = componentRuntime()
  const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  const button = runtime.evaluate(
    `<script>
      export let label
      export let loading = false
    </script><button data-loading={loading} on:click>{label}</button>`,
    resolve(presentation, 'test-button.svelte')
  )
  const status = runtime.evaluate(
    '<script>export let status</script><span>{status.code}</span>',
    resolve(presentation, 'test-status.svelte')
  )
  const handleError = jest.fn()
  runtime.modules.set('@hcengineering/ui', {
    Button: button.default,
    FocusHandler: stub.default,
    Label: stub.default,
    Status: status.default,
    createFocusManager: () => undefined
  })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError } })
  runtime.modules.set('@hcengineering/platform', jest.requireActual('@hcengineering/platform'))
  runtime.modules.set(presentation, { default: { string: { Ok: 'OK', Cancel: 'Cancel' } }, HTMLViewer: stub.default })
  const MessageBox = runtime.load(resolve(presentation, 'components/MessageBox.svelte')).default as ComponentConstructor
  const box = new MessageBox({
    target: document.body,
    props: { label: 'title', message: 'confirm', action }
  })
  const close = jest.fn()
  box.$on('close', (event) => close(event.detail))
  const [ok, cancel] = Array.from(document.querySelectorAll('button'))
  return {
    close,
    handleError,
    ok,
    cancel,
    alert: () => document.querySelector<HTMLElement>('[role=alert]'),
    destroy: () => {
      box.$destroy()
    },
    settle: async () => {
      // Let the action promise and its handlers finish, then flush the DOM update.
      await new Promise((resolve) => setTimeout(resolve, 0))
      await runtime.tick()
    }
  }
}

function deferred (): { promise: Promise<void>, resolve: () => void, reject: (reason: Error) => void } {
  let resolvePromise: () => void = () => {}
  let rejectPromise: (reason: Error) => void = () => {}
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return { promise, resolve: resolvePromise, reject: rejectPromise }
}

const forbidden = new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))

describe('MessageBox action', () => {
  it('shows the error and stays open when the action fails', async () => {
    const pending = deferred()
    const then = jest.spyOn(pending.promise, 'then')
    const box = mountMessageBox(jest.fn().mockReturnValue(pending.promise))
    try {
      box.ok.click()
      // Keeps a promise chained without a rejection handler from ending the test run.
      void then.mock.results[0]?.value.catch(() => {})
      await box.settle()
      expect(box.ok.dataset.loading).toBe('true')
      expect(box.alert()).toBeNull()

      pending.reject(forbidden)
      await box.settle()
      expect(box.ok.dataset.loading).toBe('false')
      expect(box.alert()?.textContent).toBe(platform.status.Forbidden)
      expect(box.handleError).toHaveBeenCalledWith(forbidden)
      expect(box.close).not.toHaveBeenCalled()

      box.cancel.click()
      expect(box.close.mock.calls).toEqual([[false]])
    } finally {
      box.destroy()
    }
  })

  it('clears the error and closes once when a retry succeeds', async () => {
    const first = deferred()
    const then = jest.spyOn(first.promise, 'then')
    const second = deferred()
    const action = jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const box = mountMessageBox(action)
    try {
      box.ok.click()
      void then.mock.results[0]?.value.catch(() => {})
      first.reject(forbidden)
      await box.settle()
      expect(box.alert()).not.toBeNull()

      box.ok.click()
      await box.settle()
      expect(box.alert()).toBeNull()
      expect(box.ok.dataset.loading).toBe('true')

      second.resolve()
      await box.settle()
      expect(action).toHaveBeenCalledTimes(2)
      expect(box.alert()).toBeNull()
      expect(box.close.mock.calls).toEqual([[true]])
    } finally {
      box.destroy()
    }
  })

  it('runs the action once when confirmed twice while it is pending', async () => {
    const pending = deferred()
    const action = jest.fn().mockReturnValue(pending.promise)
    const box = mountMessageBox(action)
    try {
      box.ok.click()
      box.ok.click()
      pending.resolve()
      await box.settle()
      expect(action).toHaveBeenCalledTimes(1)
      expect(box.close.mock.calls).toEqual([[true]])
    } finally {
      box.destroy()
    }
  })

  it('closes with the chosen answer when there is no action', async () => {
    const box = mountMessageBox()
    try {
      box.ok.click()
      await box.settle()
      expect(box.close.mock.calls).toEqual([[true]])

      box.cancel.click()
      expect(box.close.mock.calls).toEqual([[true], [false]])
    } finally {
      box.destroy()
    }
  })
})
