// SPDX-License-Identifier: EPL-2.0

import type { Client, DomainParams } from '@hcengineering/core'
import { PROJECT_FOLDER_OPERATION } from '@hcengineering/workbench'
import { refreshProjectFolders } from '@hcengineering/workbench-resources'

export async function changeProjectFolder (client: Client, params: DomainParams): Promise<string> {
  const { value } = await client.domainRequest<string | undefined>(PROJECT_FOLDER_OPERATION, params)
  if (value === undefined) throw new Error('Project folder operation is unavailable')
  refreshProjectFolders(client)
  return value
}
