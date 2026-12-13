// SPDX-License-Identifier: EPL-2.0

import core, { type PluginConfiguration, type TxCreateDoc } from '@hcengineering/core'
import processes, { processId } from '@hcengineering/model-process'
import buildModel from '..'

it('uses the Processes navigation label for its module configuration', () => {
  const config = buildModel()
    .getTxes()
    .find(
      (tx): tx is TxCreateDoc<PluginConfiguration> =>
        tx._class === core.class.TxCreateDoc &&
        (tx as TxCreateDoc<PluginConfiguration>).objectClass === core.class.PluginConfiguration &&
        (tx as TxCreateDoc<PluginConfiguration>).attributes.pluginId === processId
    )

  expect(config?.attributes.label).toBe(processes.string.Processes)
})

it('retains the legacy ConfigLabel resource ID', () => {
  expect(processes.string.ConfigLabel).toBe('process:string:ConfigLabel')
})
