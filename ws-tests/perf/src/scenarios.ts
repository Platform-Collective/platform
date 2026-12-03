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

import core, { generateId, SortingOrder, type Space, type TxCreateDoc, type TxRemoveDoc } from '@hcengineering/core'
import { getWorkspaceToken } from '@hcengineering/api-client'
import contact from '@hcengineering/contact'
import { type PerfContext } from './context'

/** A single measured operation. Called once per sample. */
export type Operation = () => Promise<void>

export interface Scenario {
  name: string
  description: string
  /** Relative weight of iterations; 1 = PERF_ITERATIONS samples. */
  weight?: number
  /**
   * Prepares the scenario and returns the operation to measure,
   * or undefined if the scenario is not applicable in this environment.
   */
  prepare: (ctx: PerfContext) => Promise<Operation | undefined>
}

function assert (cond: boolean, message: string): void {
  if (!cond) throw new Error(message)
}

export const scenarios: Scenario[] = [
  {
    name: 'rest.account.get',
    description: 'getAccount: baseline REST round-trip',
    prepare: async (ctx) => {
      const conn = ctx.connect()
      return async () => {
        await conn.getAccount()
      }
    }
  },
  {
    name: 'rest.find.spaces',
    description: 'findAll(core.class.Space, {})',
    prepare: async (ctx) => {
      const conn = ctx.connect()
      return async () => {
        const res = await conn.findAll(core.class.Space, {})
        assert(res.length > 0, 'no spaces found')
      }
    }
  },
  {
    name: 'rest.find.spaces-limit',
    description: 'findAll(core.class.Space, {}, { limit: 5 })',
    prepare: async (ctx) => {
      const conn = ctx.connect()
      return async () => {
        const res = await conn.findAll(core.class.Space, {}, { limit: 5 })
        assert(res.length === 5, `expected 5 spaces, got ${res.length}`)
      }
    }
  },
  {
    name: 'rest.find.lookup',
    description: 'findAll(PersonSpace) with lookup of person',
    prepare: async (ctx) => {
      const conn = ctx.connect()
      return async () => {
        const res = await conn.findAll(contact.class.PersonSpace, {}, { lookup: { person: contact.class.Person } })
        assert(res.length > 0, 'no person spaces found')
      }
    }
  },
  {
    name: 'rest.find.tx-sorted',
    description: 'findAll(core.class.Tx) sorted by modifiedOn desc, limit 50',
    prepare: async (ctx) => {
      const conn = ctx.connect()
      return async () => {
        await conn.findAll(core.class.Tx, {}, { limit: 50, sort: { modifiedOn: SortingOrder.Descending } })
      }
    }
  },
  {
    name: 'rest.fulltext.search',
    description: 'searchFulltext("John"), limit 10',
    weight: 0.5,
    prepare: async (ctx) => {
      const conn = ctx.connect()
      return async () => {
        await conn.searchFulltext({ query: 'John' }, { limit: 10 })
      }
    }
  },
  {
    name: 'rest.tx.create-remove',
    description: 'TxCreateDoc + TxRemoveDoc of a Space (write path), in a separate disposable workspace',
    weight: 0.25,
    prepare: async (ctx) => {
      if (ctx.config.writeWorkspace === '') return undefined
      const write = await ctx.openWorkspace(ctx.config.writeWorkspace)
      if (write.workspaceId === ctx.main.workspaceId || write.workspaceId === ctx.region?.workspaceId) {
        throw new Error('PERF_WRITE_WORKSPACE must be separate from both read workspaces')
      }
      const conn = ctx.connect(write)
      const account = await conn.getAccount()
      return async () => {
        const objectId = generateId<Space>()
        const create: TxCreateDoc<Space> = {
          _class: core.class.TxCreateDoc,
          space: core.space.Tx,
          _id: generateId(),
          objectSpace: core.space.Model,
          modifiedBy: account.primarySocialId,
          modifiedOn: Date.now(),
          attributes: {
            name: `perf-${objectId}`,
            description: '',
            private: false,
            archived: false,
            members: [],
            autoJoin: false
          },
          objectClass: core.class.Space,
          objectId
        }
        const remove: TxRemoveDoc<Space> = {
          _class: core.class.TxRemoveDoc,
          space: core.space.Tx,
          _id: generateId(),
          objectSpace: core.space.Model,
          modifiedBy: account.primarySocialId,
          modifiedOn: Date.now(),
          objectClass: core.class.Space,
          objectId
        }
        try {
          await conn.tx(create)
          await conn.tx(remove)
        } catch (err) {
          // The create may have been applied even if the call failed, so try to clean up anyway.
          await conn.tx(remove).catch(() => {})
          throw err
        }
      }
    }
  },
  {
    name: 'auth.workspace-login',
    description: 'login + selectWorkspace (getWorkspaceToken)',
    weight: 0.1,
    prepare: async (ctx) => {
      const { url, email, password, workspace } = ctx.config
      return async () => {
        await getWorkspaceToken(url, { email, password, workspace }, ctx.serverConfig)
      }
    }
  },
  {
    name: 'region.find.spaces',
    description: 'findAll(core.class.Space, {}) in a second-region workspace',
    prepare: async (ctx) => {
      if (ctx.region === undefined) return undefined
      const conn = ctx.connect(ctx.region)
      return async () => {
        const res = await conn.findAll(core.class.Space, {})
        assert(res.length > 0, 'no spaces found')
      }
    }
  }
]
