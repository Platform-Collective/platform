// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  ClassifierKind,
  Hierarchy,
  MeasureMetricsContext,
  systemAccount,
  TxFactory,
  type Account,
  type Class,
  type Data,
  type Doc,
  type Domain,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Tx,
  type TxApplyIf,
  type TxCUD,
  type WorkspaceUuid
} from '@hcengineering/core'
import platform, { addLocation, PlatformError, Severity, Status, type Plugin } from '@hcengineering/platform'
import serverCore, {
  createInMemoryAdapter,
  createPipeline,
  type Middleware,
  type PipelineContext,
  type TxValidator,
  type TxValidatorControl
} from '@hcengineering/server-core'
import { ApplyTxMiddleware } from '../applyTx'
import { DomainTxMiddleware } from '../domainTx'
import { TxValidatorMiddleware } from '../txValidator'

interface TestDoc extends Doc {
  name: string
  count: number
}

const testPluginId = 'test-tx-validator-traversal' as Plugin
const validatorResource = `${testPluginId}:validator:Validate` as TxValidator['validator']
const testClass = 'test:class:Validated' as Ref<Class<TestDoc>>
const derivedApplyClass = 'test:class:DerivedApply' as Ref<Class<TxApplyIf>>
const testDomain = 'test-validated' as Domain
const validate = jest.fn(async (_txes: TxCUD<Doc>[], _control: TxValidatorControl): Promise<void> => {})
addLocation(testPluginId, async () => ({ default: async () => ({ validator: { Validate: validate } }) }))

const account: Account = {
  uuid: 'test-account' as Account['uuid'],
  role: AccountRole.User,
  primarySocialId: 'test-person' as PersonId,
  socialIds: [],
  fullSocialIds: []
}
const factory = new TxFactory(account.primarySocialId)
const validator: TxValidator = {
  _id: 'test:validator:One' as Ref<TxValidator>,
  _class: serverCore.class.TxValidator,
  space: core.space.Model,
  modifiedBy: core.account.System,
  modifiedOn: 0,
  validator: validatorResource,
  objectClass: testClass
}

function makeCtx (currentAccount: Account = account): MeasureContext<SessionData> {
  return Object.assign(new MeasureMetricsContext('test', {}), {
    contextData: { account: currentAccount, removedMap: new Map() }
  }) as unknown as MeasureContext<SessionData>
}

function makeHierarchy (): Hierarchy {
  const hierarchy = new Hierarchy()
  const add = (_id: Ref<Class<any>>, extendsClass?: Ref<Class<any>>, domain?: Domain): void => {
    hierarchy.tx(
      factory.createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        { extends: extendsClass, kind: ClassifierKind.CLASS, domain } as unknown as Data<Class<Doc>>,
        _id
      )
    )
  }
  add(core.class.Obj)
  add(core.class.Doc, core.class.Obj)
  add(core.class.Tx, core.class.Doc)
  add(core.class.TxApplyIf, core.class.Tx)
  add(derivedApplyClass, core.class.TxApplyIf)
  add(testClass, core.class.Doc, testDomain)
  return hierarchy
}

function makeContext (validators: TxValidator[]): PipelineContext {
  return {
    hierarchy: makeHierarchy(),
    modelDb: { findAllSync: () => validators } as unknown as PipelineContext['modelDb'],
    workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
    branding: null,
    contextVars: {}
  }
}

async function makeMiddleware (
  validators: TxValidator[] = [validator]
): Promise<{ middleware: Middleware, next: { tx: jest.Mock, findAll: jest.Mock } }> {
  const next = { tx: jest.fn(async () => ({})), findAll: jest.fn(async () => []) }
  const middleware = await TxValidatorMiddleware.create(
    makeCtx(),
    makeContext(validators),
    next as unknown as Middleware
  )
  return { middleware, next }
}

function apply (txes: Tx[], _class: Ref<Class<TxApplyIf>> = core.class.TxApplyIf): TxApplyIf {
  const tx = factory.createTxApplyIf(core.space.Tx, undefined, [], [], txes as TxCUD<Doc>[], undefined)
  tx._class = _class
  return tx
}

function create (name: string): TxCUD<TestDoc> {
  return factory.createTxCreateDoc(testClass, core.space.Workspace, { name, count: 0 })
}

function rejectAll (): void {
  validate.mockImplementation(async () => {
    throw forbidden()
  })
}

function forbidden (): PlatformError<any> {
  return new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
}

const forbiddenError = { status: expect.objectContaining({ code: platform.status.Forbidden }) }

describe('TxValidatorMiddleware with nested apply batches', () => {
  beforeEach(() => {
    validate.mockReset()
  })

  it('rejects a write in a second-level apply before anything is stored', async () => {
    rejectAll()
    const { middleware, next } = await makeMiddleware()

    await expect(middleware.tx(makeCtx(), [apply([apply([create('nested')])])])).rejects.toMatchObject(forbiddenError)
    expect(next.tx).not.toHaveBeenCalled()
  })

  it('rejects a write in an apply of a derived class', async () => {
    rejectAll()
    const { middleware, next } = await makeMiddleware()

    await expect(middleware.tx(makeCtx(), [apply([create('derived')], derivedApplyClass)])).rejects.toMatchObject(
      forbiddenError
    )
    expect(next.tx).not.toHaveBeenCalled()
  })

  it('protects validator documents in a second-level apply', async () => {
    const { middleware, next } = await makeMiddleware([])
    const write = factory.createTxCreateDoc(serverCore.class.TxValidator, core.space.Model, {
      validator: validatorResource,
      objectClass: testClass
    })
    const batch = apply([apply([write])])

    await expect(middleware.tx(makeCtx(), [batch])).rejects.toMatchObject(forbiddenError)
    expect(next.tx).not.toHaveBeenCalled()

    await middleware.tx(makeCtx(systemAccount), [batch])
    expect(next.tx).toHaveBeenCalledWith(expect.anything(), [batch])
  })

  it('passes transactions of three levels in execution order', async () => {
    const { middleware, next } = await makeMiddleware()
    const [first, second, third, fourth, fifth] = ['1', '2', '3', '4', '5'].map(create)
    const batch = apply([first, apply([second, apply([third]), fourth])])

    await middleware.tx(makeCtx(), [batch, fifth])

    expect(validate).toHaveBeenCalledTimes(1)
    expect(validate.mock.calls[0][0]).toEqual([first, second, third, fourth, fifth])
    expect(next.tx).toHaveBeenCalledWith(expect.anything(), [batch, fifth])
  })

  it('exposes earlier changes of a deeper level through current', async () => {
    let current: Doc | undefined
    validate.mockImplementation(async (txes, control) => {
      current = await control.current(txes[txes.length - 1])
    })
    const { middleware } = await makeMiddleware()
    const created = create('created')
    const update = factory.createTxUpdateDoc(testClass, core.space.Workspace, created.objectId, { name: 'updated' })
    const last = factory.createTxUpdateDoc(testClass, core.space.Workspace, created.objectId, { name: 'last' })

    await middleware.tx(makeCtx(), [apply([apply([created, apply([update])]), last])])

    expect(current).toMatchObject({ name: 'updated' })
  })

  it('terminates on a cyclic apply and still validates its writes', async () => {
    rejectAll()
    const { middleware, next } = await makeMiddleware()
    const tx = create('cyclic')
    const outer = apply([])
    const inner = apply([outer, tx])
    outer.txes.push(inner as unknown as TxCUD<Doc>)

    await expect(middleware.tx(makeCtx(), [outer])).rejects.toMatchObject(forbiddenError)
    expect(validate.mock.calls[0][0]).toEqual([tx])
    expect(next.tx).not.toHaveBeenCalled()
  })

  it('passes nested batches on unchanged when no validators are registered', async () => {
    const { middleware, next } = await makeMiddleware([])
    const batch = apply([create('outer'), apply([create('inner')], derivedApplyClass)])

    await middleware.tx(makeCtx(), [batch])

    expect(validate).not.toHaveBeenCalled()
    expect(next.findAll).not.toHaveBeenCalled()
    expect(next.tx).toHaveBeenCalledTimes(1)
    expect(next.tx.mock.calls[0][1][0]).toBe(batch)
  })

  describe('with the same transaction object listed twice', () => {
    async function makeStorage (): Promise<{ pipeline: Middleware, count: () => Promise<number> }> {
      const context = makeContext([validator])
      const ctx = makeCtx()
      const adapter = await createInMemoryAdapter(ctx, context.hierarchy, '', context.workspace)
      context.adapterManager = {
        getAdapterName: () => 'memory',
        getAdapter: () => adapter,
        getAdapterByName: () => adapter
      } as unknown as PipelineContext['adapterManager']
      const read = {
        tx: async () => ({}),
        findAll: adapter.findAll.bind(adapter)
      }
      const pipeline = await createPipeline(
        ctx,
        [
          async (ctx, pipelineContext, next) => await TxValidatorMiddleware.create(ctx, pipelineContext, next),
          async (ctx, pipelineContext, next) => await ApplyTxMiddleware.create(ctx, pipelineContext, next),
          async (ctx, pipelineContext, next) => await DomainTxMiddleware.create(ctx, pipelineContext, next),
          async () => read as unknown as Middleware
        ],
        context
      )
      return {
        pipeline: pipeline as unknown as Middleware,
        count: async () => (await adapter.findAll<TestDoc>(ctx, testClass, {}))[0].count
      }
    }

    it('validates each occurrence, as storage applies each one', async () => {
      const seen: number[] = []
      validate.mockImplementation(async (txes, control) => {
        for (const tx of txes) {
          const current = (await control.current(tx)) as TestDoc | undefined
          if (current !== undefined) seen.push(current.count)
        }
      })
      const { pipeline, count } = await makeStorage()
      const created = create('counter')
      await pipeline.tx(makeCtx(), [created])
      const increment = factory.createTxUpdateDoc(testClass, core.space.Workspace, created.objectId, {
        $inc: { count: 1 }
      })

      await pipeline.tx(makeCtx(), [apply([increment, increment])])

      expect(await count()).toBe(2)
      expect(seen).toEqual([0, 1])
    })

    it('rejects a batch whose repeated transaction exceeds a limit', async () => {
      validate.mockImplementation(async (txes, control) => {
        for (const tx of txes) {
          const current = (await control.current(tx)) as TestDoc | undefined
          if (current !== undefined && current.count >= 1) throw forbidden()
        }
      })
      const { pipeline, count } = await makeStorage()
      const created = create('limited')
      await pipeline.tx(makeCtx(), [created])
      const increment = factory.createTxUpdateDoc(testClass, core.space.Workspace, created.objectId, {
        $inc: { count: 1 }
      })

      await expect(pipeline.tx(makeCtx(), [apply([increment, increment])])).rejects.toMatchObject(forbiddenError)
      expect(await count()).toBe(0)
    })
  })
})
