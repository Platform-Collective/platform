// SPDX-License-Identifier: EPL-2.0

import core, { systemAccount, type Doc, type Ref, type TxApplyIf } from '@hcengineering/core'

import { createRestTxOperations } from '../rest/tx'

it('uses the system session author for a conditional REST write', async () => {
  const account = { ...systemAccount, primarySocialId: core.account.System }
  const writes: TxApplyIf[] = []
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname
    switch (path) {
      case '/api/v1/account/workspace':
        return Response.json(account)
      case '/api/v1/load-model/workspace':
        return Response.json([])
      case '/api/v1/tx/workspace':
        writes.push(JSON.parse(String(init?.body)) as TxApplyIf)
        return Response.json({ success: true })
      default:
        throw new Error(`Unexpected REST path: ${path}`)
    }
  })
  try {
    const client = await createRestTxOperations('http://workspace.test', 'workspace', 'test')
    const claim = client.apply('test')
    const id = 'test:doc' as Ref<Doc>
    claim.match(core.class.Doc, { _id: id })
    await claim.updateDoc(core.class.Doc, core.space.Workspace, id, {}, undefined, undefined, core.account.System)

    expect((await claim.commit()).result).toBe(true)
    expect(writes).toMatchObject([
      {
        _class: core.class.TxApplyIf,
        modifiedBy: core.account.System,
        txes: [{ modifiedBy: core.account.System }]
      }
    ])
  } finally {
    fetch.mockRestore()
  }
})
