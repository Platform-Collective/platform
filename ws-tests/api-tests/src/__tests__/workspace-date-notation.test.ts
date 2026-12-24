// SPDX-License-Identifier: EPL-2.0

import { getClient as getAccountClient } from '@hcengineering/account-client'
import {
  createRestClient,
  getWorkspaceToken,
  loadServerConfig,
  type RestClient,
  type WorkspaceToken
} from '@hcengineering/api-client'
import core, { AccountRole, systemAccountUuid } from '@hcengineering/core'
import { generateToken } from '@hcengineering/server-token'
import setting, { type WorkspaceSetting } from '@hcengineering/setting'

describe('workspace date notation persistence', () => {
  const frontUrl = process.env.FRONT_URL ?? 'http://huly.local:8083'
  let workspace: WorkspaceToken
  let writer: RestClient
  let secondSession: RestClient
  let member: RestClient
  let original: WorkspaceSetting | undefined

  beforeAll(async () => {
    const config = await loadServerConfig(frontUrl)
    workspace = await getWorkspaceToken(
      frontUrl,
      { email: 'user1', password: '1234', workspace: 'api-tests' },
      config
    )
    writer = createRestClient(
      workspace.endpoint,
      workspace.workspaceId,
      generateToken(systemAccountUuid, workspace.workspaceId, undefined, 'secret')
    )
    secondSession = createRestClient(workspace.endpoint, workspace.workspaceId, workspace.token)
    let memberWorkspace: WorkspaceToken
    try {
      memberWorkspace = await getWorkspaceToken(
        frontUrl,
        { email: 'user2', password: '1234', workspace: 'api-tests' },
        config
      )
    } catch {
      const adminClient = getAccountClient(
        config.ACCOUNTS_URL,
        generateToken(systemAccountUuid, undefined, { service: 'workspace', admin: 'true' }, 'secret')
      )
      await adminClient.assignWorkspace('user2', workspace.workspaceId, AccountRole.User)
      memberWorkspace = await getWorkspaceToken(
        frontUrl,
        { email: 'user2', password: '1234', workspace: 'api-tests' },
        config
      )
    }
    member = createRestClient(memberWorkspace.endpoint, memberWorkspace.workspaceId, memberWorkspace.token)
    original = await writer.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    if (original === undefined) {
      await writer.createDoc(
        setting.class.WorkspaceSetting,
        core.space.Workspace,
        {},
        setting.ids.WorkspaceSetting
      )
    } else {
      await writer.update(original, { dateNotation: undefined })
    }
  }, 120000)

  afterAll(async () => {
    if (writer === undefined) return
    const current = await writer.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    if (current === undefined) return
    if (original === undefined) {
      await writer.remove(current)
    } else {
      await writer.update(current, { dateNotation: original.dateNotation })
    }
  }, 120000)

  it('persists optional values and reads changes from a second client', async () => {
    let stored = await secondSession.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    expect(stored?.dateNotation).toBeUndefined()
    if (stored === undefined) throw new Error('Expected the workspace settings singleton')

    await writer.update(stored, { dateNotation: 'iso' })
    stored = await secondSession.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    expect(stored?.dateNotation).toBe('iso')

    if (stored === undefined) throw new Error('Expected the updated workspace settings singleton')
    await writer.update(stored, { dateNotation: 'regional' })
    stored = await secondSession.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    expect(stored?.dateNotation).toBe('regional')
  })

  it('rejects changes from a non-privileged member', async () => {
    const stored = await writer.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    if (stored === undefined) throw new Error('Expected the workspace settings singleton')
    const dateNotation = stored.dateNotation === 'iso' ? 'regional' : 'iso'

    await expect(member.update(stored, { dateNotation })).rejects.toThrow()

    const unchanged = await secondSession.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
    expect(unchanged?.dateNotation).toBe(stored.dateNotation)
  })
})
