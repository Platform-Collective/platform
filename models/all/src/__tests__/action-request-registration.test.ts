// SPDX-License-Identifier: EPL-2.0

import core, {
  fillConfiguration,
  pluginFilterTx,
  type Class,
  type Doc,
  type PluginConfiguration,
  type Ref,
  type TxCreateDoc
} from '@hcengineering/core'
import buildModel from '..'

it('registers the action request class in the workspace model', () => {
  const requestClass = 'action-request:class:ActionRequest' as Ref<Class<Doc>>
  const classes = buildModel()
    .getTxes()
    .filter((tx): tx is TxCreateDoc<Class<Doc>> => tx._class === core.class.TxCreateDoc)
    .filter((tx) => tx.objectClass === core.class.Class)
    .map((tx) => tx.objectId)

  expect(classes).toContain(requestClass)
})

it('registers validators for action requests and issue counters', () => {
  const validators = buildModel()
    .getTxes()
    .filter((tx): tx is TxCreateDoc<Doc> => tx._class === core.class.TxCreateDoc)
    .filter((tx) => tx.objectClass === ('server-core:class:TxValidator' as Ref<Class<Doc>>))
    .map((tx) => tx.attributes)

  expect(validators).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ objectClass: 'action-request:class:ActionRequest' }),
      expect.objectContaining({ objectClass: 'core:class:Doc', domain: 'task' })
    ])
  )
})

it('keeps the workspace feature and its UI disabled by default', () => {
  const txes = buildModel().getTxes()
  const configs = new Map<Ref<PluginConfiguration>, PluginConfiguration>()
  fillConfiguration(txes, configs)
  const config = Array.from(configs.values()).find((it) => it.pluginId === 'action-request')

  expect(config).toMatchObject({ enabled: false, hidden: false })
  if (config === undefined) throw new Error('Missing action request configuration')
  const filtered = pluginFilterTx([config], configs, txes)
  const creates = filtered.filter((tx): tx is TxCreateDoc<Doc> => tx._class === core.class.TxCreateDoc)

  expect(creates.some((tx) => tx.objectId === 'action-request:action:RequestResponse')).toBe(false)
  expect(
    creates.some(
      (tx) =>
        tx.objectClass === 'workbench:class:ApplicationNavModel' &&
        (Reflect.get(tx.attributes, 'specials') as Array<{ id: string }> | undefined)?.some(
          (it) => it.id === 'action-requests'
        ) === true
    )
  ).toBe(false)
  const extensions = creates
    .filter((tx) => tx.objectClass === 'presentation:class:ComponentPointExtension')
    .map((tx) => Reflect.get(tx.attributes, 'component'))
  expect(extensions).not.toContain('action-request:component:ActionRequestInput')
  expect(extensions).not.toContain('action-request:component:IssueActionRequests')
})
