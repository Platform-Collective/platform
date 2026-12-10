import { createComponentLoader, type ComponentLoadState } from '../components/Component.helpers'

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function setup (resources: Record<string, any>): {
  update: (is: any) => void
  last: () => ComponentLoadState
} {
  let last: ComponentLoadState = { Ctor: undefined, loading: false, error: undefined }
  const update = createComponentLoader({
    getResource: (id: any) => resources[id](),
    onState: (s) => {
      last = s
    }
  })
  return { update, last: () => last }
}

const Ctor = function Ctor (): void {}

describe('createComponentLoader', () => {
  const failing = async (): Promise<any> => await Promise.reject(new Error('load failed'))

  it('clears a previous error when switching to an async resource', async () => {
    const { update, last } = setup({ bad: failing, good: async () => await Promise.resolve(Ctor) })
    update('bad')
    await flush()
    expect(last().error).toBeDefined()
    update('good')
    await flush()
    expect(last().Ctor).toBe(Ctor)
    expect(last().error).toBeUndefined()
    expect(last().loading).toBe(false)
  })

  it('clears a previous error when switching to an already loaded resource', async () => {
    const { update, last } = setup({ bad: failing, loaded: () => Ctor })
    update('bad')
    await flush()
    expect(last().error).toBeDefined()
    update('loaded')
    expect(last().Ctor).toBe(Ctor)
    expect(last().error).toBeUndefined()
  })

  it('clears a previous error when switching to a constructor', async () => {
    const { update, last } = setup({ bad: failing })
    update('bad')
    await flush()
    expect(last().error).toBeDefined()
    update(Ctor)
    expect(last().Ctor).toBe(Ctor)
    expect(last().error).toBeUndefined()
  })

  it('resets loading when is becomes empty during a load', async () => {
    let resolve: (c: any) => void = () => {}
    const { update, last } = setup({
      slow: async () =>
        await new Promise((_resolve) => {
          resolve = _resolve
        })
    })
    update('slow')
    expect(last().loading).toBe(true)
    update(undefined as any)
    expect(last().loading).toBe(false)
    resolve(Ctor)
    await flush()
    expect(last().loading).toBe(false)
    expect(last().Ctor).toBeUndefined()
  })
})
