//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, {
  type MeasureContext,
  type Ref,
  type Space,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { DbAdapter, StorageAdapter } from '@hcengineering/server-core'
import { buildModel, initModel } from '../index'

function testContext (): MeasureContext & { error: jest.Mock, withSync: jest.Mock } {
  const ctx: any = {
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    withSync: jest.fn((_name: string, _params: unknown, op: (ctx: MeasureContext) => unknown) => op(ctx))
  }
  return ctx
}

// An update whose document never exists stays unapplied.
const unapplied = new TxFactory(core.account.System).createTxUpdateDoc(
  core.class.Space,
  core.space.Model,
  'missing-space' as Ref<Space>,
  { name: 'x' }
)

describe('buildModel required transactions', () => {
  const previous = process.env.MODEL_UPGRADE_STRICT

  afterEach(() => {
    if (previous === undefined) delete process.env.MODEL_UPGRADE_STRICT
    else process.env.MODEL_UPGRADE_STRICT = previous
  })

  it('reports unapplied required transactions and continues by default', async () => {
    delete process.env.MODEL_UPGRADE_STRICT
    const ctx = testContext()

    await expect(buildModel(ctx, [unapplied], [unapplied])).resolves.toBeDefined()

    expect(ctx.error).toHaveBeenCalledWith(
      expect.stringContaining('MODEL_UPGRADE_STRICT'),
      expect.objectContaining({ count: 1, txIds: [unapplied._id] })
    )
  })

  it('fails with MODEL_UPGRADE_STRICT=true', async () => {
    process.env.MODEL_UPGRADE_STRICT = 'true'
    const ctx = testContext()

    await expect(buildModel(ctx, [unapplied], [unapplied])).rejects.toThrow(
      `Failed to apply required model transactions: ${unapplied._id}`
    )
  })
})

describe('initModel required transactions', () => {
  const previous = { strict: process.env.MODEL_UPGRADE_STRICT, dbUrl: process.env.DB_URL }

  beforeEach(() => {
    process.env.DB_URL = 'test://db'
  })

  afterEach(() => {
    if (previous.strict === undefined) delete process.env.MODEL_UPGRADE_STRICT
    else process.env.MODEL_UPGRADE_STRICT = previous.strict
    if (previous.dbUrl === undefined) delete process.env.DB_URL
    else process.env.DB_URL = previous.dbUrl
  })

  function adapters (): { adapter: DbAdapter, storage: StorageAdapter, upload: jest.Mock, close: jest.Mock } {
    const upload = jest.fn(async () => {})
    const close = jest.fn(async () => {})
    const adapter = { upload, close } as unknown as DbAdapter
    const storage = { make: jest.fn(async () => {}) } as unknown as StorageAdapter
    return { adapter, storage, upload, close }
  }

  const logger = { log: jest.fn(), error: jest.fn() }
  const workspace = 'workspace' as WorkspaceUuid

  it('rejects before the database is created with MODEL_UPGRADE_STRICT=true', async () => {
    process.env.MODEL_UPGRADE_STRICT = 'true'
    const ctx = testContext()
    const { adapter, storage, upload, close } = adapters()

    await expect(initModel(ctx, workspace, [unapplied], adapter, storage, logger, async () => {})).rejects.toThrow(
      `Failed to apply required model transactions: ${unapplied._id}`
    )

    expect(upload).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('skips the extra model build by default', async () => {
    delete process.env.MODEL_UPGRADE_STRICT
    const ctx = testContext()
    const { adapter, storage, upload, close } = adapters()

    await expect(
      initModel(ctx, workspace, [unapplied], adapter, storage, logger, async () => {})
    ).resolves.toBeUndefined()

    expect(ctx.withSync).not.toHaveBeenCalled()
    expect(ctx.error).not.toHaveBeenCalled()
    expect(upload).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
