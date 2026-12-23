// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import { Analytics } from '@hcengineering/analytics'
import login from '@hcengineering/login'
import { getMetadata } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import type { Readable } from 'svelte/store'

export function syncLanguagePreference (language: Readable<string>): () => void {
  let savedLocale: string | undefined
  let pendingWrite = Promise.resolve()

  return language.subscribe((locale) => {
    if (locale === '' || locale === savedLocale) return
    savedLocale = locale

    const accountsUrl = getMetadata(login.metadata.AccountsUrl)
    const token = getMetadata(presentation.metadata.Token)
    if (accountsUrl === undefined || token === undefined) return

    pendingWrite = pendingWrite
      .then(async () => {
        await getClient(accountsUrl, token).setLocale(locale)
      })
      .catch((err) => {
        Analytics.handleError(err)
      })
  })
}
