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

import {
  createRestClient,
  getWorkspaceToken,
  loadServerConfig,
  type RestClient,
  type ServerConfig,
  type WorkspaceToken
} from '@hcengineering/api-client'
import { getClient as getAccountClient } from '@hcengineering/account-client'
import { MeasureMetricsContext, pickPrimarySocialId, systemAccountUuid, type SocialId } from '@hcengineering/core'
import { ensureEmployee } from '@hcengineering/contact'
import { generateToken } from '@hcengineering/server-token'

export interface PerfConfig {
  /** Front URL used to load server config and log in. */
  url: string
  email: string
  password: string
  /** Main workspace (default region). */
  workspace: string
  /** Workspace in a second region; region scenarios are skipped when empty. */
  regionWorkspace: string
  /** Disposable workspace for write scenarios, so their data never affects read scenarios. */
  writeWorkspace: string
  /** Server secret used to issue a system token for test setup only. */
  secret: string
}

export function configFromEnv (): PerfConfig {
  return {
    url: process.env.PERF_URL ?? 'http://huly.local:8083',
    email: process.env.PERF_EMAIL ?? 'user1',
    password: process.env.PERF_PASSWORD ?? '1234',
    workspace: process.env.PERF_WORKSPACE ?? 'api-tests',
    regionWorkspace: process.env.PERF_REGION_WORKSPACE ?? 'api-tests-cr',
    writeWorkspace: process.env.PERF_WRITE_WORKSPACE ?? 'perf-write',
    secret: process.env.PERF_SECRET ?? 'secret'
  }
}

export interface PerfContext {
  config: PerfConfig
  serverConfig: ServerConfig
  main: WorkspaceToken
  region?: WorkspaceToken
  connect: (ws?: WorkspaceToken) => RestClient
  openWorkspace: (workspace: string) => Promise<WorkspaceToken>
}

async function ensureEmployeeFor (config: PerfConfig, serverConfig: ServerConfig, ws: WorkspaceToken): Promise<void> {
  const accountClient = getAccountClient(serverConfig.ACCOUNTS_URL, ws.token)
  const person = await accountClient.getPerson()
  const socialIds: SocialId[] = await accountClient.getSocialIds(true)
  // Employee mixin creation is privileged; the system token is used only for setup.
  const systemClient = createRestClient(
    ws.endpoint,
    ws.workspaceId,
    generateToken(systemAccountUuid, ws.workspaceId, undefined, config.secret)
  )
  await ensureEmployee(
    new MeasureMetricsContext('perf-setup', {}),
    {
      uuid: ws.info.account,
      role: ws.info.role,
      primarySocialId: pickPrimarySocialId(socialIds)._id,
      socialIds: socialIds.map((si) => si._id),
      fullSocialIds: socialIds
    },
    systemClient,
    socialIds,
    async () => person
  )
}

export async function createPerfContext (config: PerfConfig): Promise<PerfContext> {
  const serverConfig = await loadServerConfig(config.url)
  const login = async (workspace: string): Promise<WorkspaceToken> =>
    await getWorkspaceToken(config.url, { email: config.email, password: config.password, workspace }, serverConfig)

  const openWorkspace = async (workspace: string): Promise<WorkspaceToken> => {
    const ws = await login(workspace)
    await ensureEmployeeFor(config, serverConfig, ws)
    return ws
  }

  const main = await openWorkspace(config.workspace)
  const region = config.regionWorkspace !== '' ? await openWorkspace(config.regionWorkspace) : undefined

  return {
    config,
    serverConfig,
    main,
    region,
    connect: (ws?: WorkspaceToken) => {
      const tok = ws ?? main
      return createRestClient(tok.endpoint, tok.workspaceId, tok.token)
    },
    openWorkspace
  }
}
