// SPDX-License-Identifier: EPL-2.0

import type { Department } from '@hcengineering/hr'
import type { IntlString } from '@hcengineering/platform'
import hr from './plugin'

/** Name the HR migration stores for the root department when it creates it. */
const ROOT_DEPARTMENT_DEFAULT_NAME = 'Organization'

/**
 * Label shown instead of the stored name while the root department still carries its default name.
 * A renamed root and every other department are shown as stored.
 */
export function getRootDepartmentLabel (department: Department): IntlString | undefined {
  if (department._id !== hr.ids.Head || department.name !== ROOT_DEPARTMENT_DEFAULT_NAME) {
    return undefined
  }
  return hr.string.Organization
}
