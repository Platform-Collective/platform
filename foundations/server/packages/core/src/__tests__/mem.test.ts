// SPDX-License-Identifier: EPL-2.0

import core, {
  ClassifierKind,
  DOMAIN_TRANSIENT,
  Hierarchy,
  MeasureMetricsContext,
  TxFactory,
  type Class,
  type Doc,
  type Ref,
  type WorkspaceUuid
} from '@hcengineering/core'
import { createInMemoryAdapter } from '../mem'

it('removes expired tab records from both ID and class reads without clearing another tab', async () => {
  const ctx = new MeasureMetricsContext('transient-cleanup', {})
  const hierarchy = new Hierarchy()
  const factory = new TxFactory(core.account.System)
  const typing = 'test:class:TypingIndicator' as Ref<Class<Doc>>
  for (const [id, parent] of [
    [core.class.Doc, undefined],
    [typing, core.class.Doc]
  ] as const) {
    hierarchy.tx(
      factory.createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        { kind: ClassifierKind.CLASS, extends: parent, label: '' as Class<Doc>['label'], domain: DOMAIN_TRANSIENT },
        id
      )
    )
  }
  const adapter = await createInMemoryAdapter(ctx, hierarchy, '', {
    uuid: 'test' as WorkspaceUuid,
    url: 'test'
  })
  const expired = factory.createTxCreateDoc(typing, core.space.Space, {}, 'typing:issue:person:expired' as Ref<Doc>)
  const active = factory.createTxCreateDoc(typing, core.space.Space, {}, 'typing:issue:person:active' as Ref<Doc>)
  await adapter.tx(ctx, expired, active)
  expect(await adapter.load(ctx, DOMAIN_TRANSIENT, [expired.objectId])).toHaveLength(1)

  await adapter.clean(ctx, DOMAIN_TRANSIENT, [expired.objectId, expired.objectId])

  expect(await adapter.load(ctx, DOMAIN_TRANSIENT, [expired.objectId])).toHaveLength(0)
  expect((await adapter.findAll(ctx, typing, {})).map((doc) => doc._id)).toEqual([active.objectId])
})
