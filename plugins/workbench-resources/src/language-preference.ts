// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import { Analytics } from '@hcengineering/analytics'
import { getCurrentAccount, type AccountUuid } from '@hcengineering/core'
import login from '@hcengineering/login'
import { LanguagePreferenceEvent, addEventListener, getMetadata, removeEventListener } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'

const MAX_WRITE_ATTEMPTS = 3

export function syncLanguagePreference (account: AccountUuid): () => void {
  const storageKey = `workbench-language-preference:${account}`
  const lockName = `workbench-language-preference-${account}`
  let lastWritten: string | undefined
  let queue = Promise.resolve()

  const sessionIsActive = (): boolean => {
    if (getMetadata(presentation.metadata.Token) == null) return false
    try {
      return getCurrentAccount().uuid === account
    } catch {
      return false
    }
  }

  const write = async (): Promise<void> => {
    let locale: string | null
    try {
      locale = localStorage.getItem(storageKey)
    } catch (err) {
      Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      return
    }
    if (locale === null || locale === '' || locale === lastWritten) return

    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      if (!sessionIsActive()) return
      const accountsUrl = getMetadata(login.metadata.AccountsUrl)
      const token = getMetadata(presentation.metadata.Token)
      if (accountsUrl === undefined || token == null) return
      try {
        await getClient(accountsUrl, token).setLocale(locale)
        lastWritten = locale
        return
      } catch (err) {
        if (attempt + 1 === MAX_WRITE_ATTEMPTS) {
          Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
        }
      }
    }
  }

  const onLanguagePreference = (_event: string, locale: unknown): Promise<void> => {
    if (!sessionIsActive() || typeof locale !== 'string' || locale === '') return Promise.resolve()
    try {
      localStorage.setItem(storageKey, locale)
    } catch (err) {
      Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      return Promise.resolve()
    }
    if (navigator.locks === undefined) {
      queue = queue.then(write).catch((err) => {
        Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      })
    } else {
      void navigator.locks.request(lockName, write).catch((err) => {
        Analytics.handleError(err instanceof Error ? err : new Error(String(err)))
      })
    }
    return Promise.resolve()
  }

  addEventListener(LanguagePreferenceEvent, onLanguagePreference)
  return () => {
    removeEventListener(LanguagePreferenceEvent, onLanguagePreference)
  }
}
