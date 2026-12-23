// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import { Analytics } from '@hcengineering/analytics'
import { getCurrentAccount, type AccountUuid } from '@hcengineering/core'
import login from '@hcengineering/login'
import { addEventListener, getMetadata, removeEventListener } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import { LanguagePreferenceEvent } from '@hcengineering/theme'

export function syncLanguagePreference (account: AccountUuid): () => void {
  let active = true

  const onLanguagePreference = async (_event: string, locale: string): Promise<void> => {
    if (!active || locale === '' || getCurrentAccount().uuid !== account) return

    const accountsUrl = getMetadata(login.metadata.AccountsUrl)
    const token = getMetadata(presentation.metadata.Token)
    if (accountsUrl === undefined || token == null) return

    try {
      await getClient(accountsUrl, token).setLocale(locale)
    } catch (err) {
      Analytics.handleError(err)
    }
  }

  addEventListener(LanguagePreferenceEvent, onLanguagePreference)

  return () => {
    active = false
    removeEventListener(LanguagePreferenceEvent, onLanguagePreference)
  }
}
