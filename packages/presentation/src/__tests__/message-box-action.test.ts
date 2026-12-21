/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

const presentation = resolve(__dirname, '..')

function mountMessageBox (
  action: () => Promise<void>,
  retryOnError: boolean
): {
  close: jest.Mock
  submit: () => void
  button: HTMLButtonElement
  destroy: () => void
  tick: () => Promise<void>
} {
  const runtime = componentRuntime()
  const stub = runtime.evaluate('', resolve(presentation, 'test-empty.svelte'))
  const button = runtime.evaluate(
    `<script>
      export let label
      export let disabled = false
      export let loading = false
    </script><button {disabled} data-loading={loading} on:click>{label}</button>`,
    resolve(presentation, 'test-button.svelte')
  )
  runtime.modules.set('@hcengineering/ui', {
    Button: button.default,
    FocusHandler: stub.default,
    Label: stub.default,
    Status: stub.default,
    createFocusManager: () => undefined
  })
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  runtime.modules.set('@hcengineering/platform', require('@hcengineering/platform'))
  runtime.modules.set(presentation, { default: { string: { Ok: 'OK', Cancel: 'Cancel' } }, HTMLViewer: stub.default })
  const component = runtime.load(resolve(presentation, 'components/MessageBox.svelte'))
  const MessageBox = component.default as ComponentConstructor
  const box = new MessageBox({
    target: document.body,
    props: { label: 'title', message: 'confirm', action, retryOnError }
  })
  const close = jest.fn()
  box.$on('close', close)
  const submitButton = document.querySelector('button') as HTMLButtonElement
  return {
    close,
    submit: () => submitButton.click(),
    button: submitButton,
    destroy: () => {
      box.$destroy()
    },
    tick: runtime.tick
  }
}

it.each([true, false])('handles rejection and resets loading (retryOnError=%s)', async (retryOnError) => {
  let rejectAction: (reason: Error) => void = () => {}
  const rejection = new Promise<void>((resolve, reject) => {
    rejectAction = reject
  })
  const then = jest.spyOn(rejection, 'then')
  const action = jest.fn().mockReturnValueOnce(rejection).mockResolvedValue(undefined)
  const box = mountMessageBox(action, retryOnError)
  try {
    box.submit()
    // Observe the failed branch's detached promise on the unfixed component.
    void then.mock.results[0]?.value.catch(() => {})
    await box.tick()
    expect(box.button.dataset.loading).toBe('true')

    rejectAction(new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {})))
    await box.tick()
    await box.tick()
    expect(box.button.dataset.loading).toBe('false')
    expect(document.querySelector('[role=alert]')).not.toBeNull()
    expect(box.close).not.toHaveBeenCalled()

    box.submit()
    await box.tick()
    await box.tick()
    expect(action).toHaveBeenCalledTimes(retryOnError ? 2 : 1)
    expect(box.close).toHaveBeenCalledTimes(retryOnError ? 1 : 0)
  } finally {
    box.destroy()
  }
})
