// SPDX-License-Identifier: EPL-2.0

import { hasAccountRole, type Account, type Ref } from '@hcengineering/core'
import type { Application } from '@hcengineering/workbench'

export interface StartApplicationChoices {
  account: Account
  personal?: string
  workspace?: Ref<Application> | null
  deployment?: string
  hidden?: ReadonlyArray<Ref<Application>>
  disabled?: ReadonlyArray<Ref<Application>>
  excluded?: readonly string[]
}

const APPS_WITH_DEDICATED_ENTRY = new Set(['inbox', 'notification', 'setting'])

export function canSelectStartApplication (app: Application, account: Account): boolean {
  return (
    (!app.hidden || APPS_WITH_DEDICATED_ENTRY.has(app.alias)) &&
    (app.accessLevel === undefined || hasAccountRole(account, app.accessLevel))
  )
}

export function resolveStartApplication (
  apps: Application[],
  choices: StartApplicationChoices
): Application | undefined {
  const available = apps.filter(
    (app) =>
      canSelectStartApplication(app, choices.account) &&
      !(choices.hidden ?? []).includes(app._id) &&
      !(choices.disabled ?? []).includes(app._id) &&
      !(choices.excluded ?? []).includes(app.alias)
  )
  const personal = available.find((app) => app.alias === choices.personal)
  if (personal !== undefined) return personal
  const workspace = available.find((app) => app._id === choices.workspace)
  if (workspace !== undefined) return workspace
  return available.find((app) => app.alias === choices.deployment) ?? available.find((app) => !app.hidden)
}
