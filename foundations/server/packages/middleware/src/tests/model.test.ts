// SPDX-License-Identifier: EPL-2.0

import core, {
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type PluginConfiguration,
  type Ref,
  type SessionData,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import { type IntlString, type Plugin } from '@hcengineering/platform'
import { type PipelineContext } from '@hcengineering/server-core'
import { ModelMiddleware } from '../model'

it('replaces a system plugin configuration before applying persisted workspace updates', async () => {
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const factory = new TxFactory(core.account.System)
  const configId = 'plugin-configuration-process' as Ref<PluginConfiguration>
  const replacement = factory.createTxCreateDoc(
    core.class.PluginConfiguration,
    core.space.Model,
    {
      pluginId: 'process' as Plugin,
      transactions: [],
      label: 'process:string:Processes' as IntlString,
      enabled: true,
      beta: false
    },
    configId
  )
  const persistedUpdate = factory.createTxUpdateDoc(core.class.PluginConfiguration, core.space.Model, configId, {
    enabled: false
  })
  const getModel = jest.fn(async () => [persistedUpdate])
  const hierarchy = new Hierarchy()
  const modelDb = new ModelDb(hierarchy)
  const context = {
    hierarchy,
    modelDb,
    workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
    branding: null,
    contextVars: {},
    adapterManager: { getAdapter: () => ({ getModel }) }
  } as unknown as PipelineContext

  const middleware = await ModelMiddleware.doCreate(ctx, context, undefined, [replacement])

  expect(modelDb.findObject(configId)).toMatchObject({
    label: 'process:string:Processes',
    enabled: false
  })
  await expect(middleware.loadModel(ctx, 0)).resolves.toEqual([replacement, persistedUpdate])
})
