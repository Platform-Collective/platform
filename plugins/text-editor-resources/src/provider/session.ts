// SPDX-License-Identifier: EPL-2.0
import { getMetadata } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import { navigate } from '@hcengineering/ui'
import { logOut } from '@hcengineering/workbench'

let loggingOutToken: string | undefined

export function endCollaborationSession (token: string): void {
  if (getMetadata(presentation.metadata.Token) !== token || loggingOutToken === token) return

  loggingOutToken = token
  void logOut()
    .then(() => {
      const activeToken = getMetadata(presentation.metadata.Token)
      if (activeToken == null || activeToken === token) navigate({ path: ['login'] })
    })
    .catch((err) => {
      console.error('Failed to log out after the collaboration session expired', err)
    })
    .finally(() => {
      if (loggingOutToken === token) loggingOutToken = undefined
    })
}
