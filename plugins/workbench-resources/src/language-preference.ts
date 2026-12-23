// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import { Analytics } from '@hcengineering/analytics'
import { getCurrentAccount, type AccountUuid } from '@hcengineering/core'
import login from '@hcengineering/login'
import { addEventListener, getMetadata, removeEventListener } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import { LanguagePreferenceEvent } from '@hcengineering/theme'

const MAX_WRITE_ATTEMPTS = 3
const RETRY_DELAY_MS = 250

interface LanguageChoice {
  account: AccountUuid
  locale: string
  selectedAt: number
  tabId: string
  sequence: number
}

function isNewer (choice: LanguageChoice | undefined, current: LanguageChoice | undefined): choice is LanguageChoice {
  if (choice === undefined) return false
  if (current === undefined) return true
  if (choice.selectedAt !== current.selectedAt) return choice.selectedAt > current.selectedAt
  if (choice.tabId !== current.tabId) return choice.tabId > current.tabId
  return choice.sequence > current.sequence
}

function parseChoice (value: string | null, account: AccountUuid): LanguageChoice | undefined {
  if (value === null) return undefined
  try {
    const choice = JSON.parse(value) as Partial<LanguageChoice>
    if (
      choice.account !== account ||
      typeof choice.locale !== 'string' ||
      choice.locale === '' ||
      typeof choice.selectedAt !== 'number' ||
      !Number.isFinite(choice.selectedAt) ||
      typeof choice.tabId !== 'string' ||
      typeof choice.sequence !== 'number' ||
      !Number.isFinite(choice.sequence)
    ) {
      return undefined
    }
    return choice as LanguageChoice
  } catch {
    return undefined
  }
}

async function waitForRetry (signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timeout)
      resolve()
    }
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, RETRY_DELAY_MS)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
}

export function syncLanguagePreference (account: AccountUuid): () => void {
  const storageKey = `workbench-language-preference:${account}`
  const tabId = `${Date.now()}-${Math.random()}`
  const running = new Set<LanguageChoice>()
  const controllers = new Set<AbortController>()
  let latestChoice: LanguageChoice | undefined
  let sequence = 0
  let active = true

  const sessionIsActive = (): boolean => {
    if (!active || getMetadata(presentation.metadata.Token) == null) return false
    try {
      return getCurrentAccount().uuid === account
    } catch {
      return false
    }
  }

  const abortWrites = (): void => {
    for (const controller of controllers) controller.abort()
  }

  const startChoice = (choice: LanguageChoice): void => {
    if (!sessionIsActive() || choice !== latestChoice || running.has(choice)) return
    running.add(choice)
    const controller = new AbortController()
    controllers.add(controller)

    void (async () => {
      try {
        for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
          if (!sessionIsActive() || choice !== latestChoice || controller.signal.aborted) return
          const accountsUrl = getMetadata(login.metadata.AccountsUrl)
          const token = getMetadata(presentation.metadata.Token)
          if (accountsUrl === undefined || token == null) return

          try {
            await getClient(accountsUrl, token).setLocale(choice.locale, controller.signal)
            return
          } catch (err) {
            if (!sessionIsActive() || choice !== latestChoice || controller.signal.aborted) return
            if (attempt + 1 === MAX_WRITE_ATTEMPTS) {
              Analytics.handleError(err)
              return
            }
            await waitForRetry(controller.signal)
          }
        }
      } finally {
        controllers.delete(controller)
        running.delete(choice)
        const nextChoice = latestChoice
        if (sessionIsActive() && nextChoice !== choice && isNewer(nextChoice, choice)) {
          startChoice(nextChoice)
        }
      }
    })()
  }

  const onLanguagePreference = (_event: string, locale: unknown): Promise<void> => {
    if (!sessionIsActive() || typeof locale !== 'string' || locale === '') return Promise.resolve()
    const choice: LanguageChoice = {
      account,
      locale,
      selectedAt: Date.now(),
      tabId,
      sequence: ++sequence
    }
    latestChoice = choice
    try {
      localStorage.setItem(storageKey, JSON.stringify(choice))
    } catch (err) {
      Analytics.handleError(err)
    }
    abortWrites()
    startChoice(choice)
    return Promise.resolve()
  }

  const onStorage = (event: StorageEvent): void => {
    if (event.key !== storageKey) return
    const choice = parseChoice(event.newValue, account)
    if (!isNewer(choice, latestChoice)) return
    latestChoice = choice
    abortWrites()
  }

  addEventListener(LanguagePreferenceEvent, onLanguagePreference)
  window.addEventListener('storage', onStorage)

  return () => {
    active = false
    latestChoice = undefined
    removeEventListener(LanguagePreferenceEvent, onLanguagePreference)
    window.removeEventListener('storage', onStorage)
    abortWrites()
  }
}
