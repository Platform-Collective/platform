// SPDX-License-Identifier: EPL-2.0

import { getCurrentAccount, hasAccountRole } from '@hcengineering/core'
import { createQuery, isAdminUser, isDisabled } from '@hcengineering/presentation'
import setting, { type SettingsCategory } from '@hcengineering/setting'

export function queryWorkspaceCategories (onResult: (categories: SettingsCategory[]) => void): void {
  const account = getCurrentAccount()
  const admin = isAdminUser()
  createQuery().query(
    setting.class.WorkspaceSettingCategory,
    {},
    (categories) => {
      onResult(
        categories.filter(
          (category) =>
            hasAccountRole(account, category.role) &&
            !isDisabled(category.feature ?? '') &&
            (admin || !(category.adminOnly ?? false))
        )
      )
    },
    { sort: { order: 1 } }
  )
}
