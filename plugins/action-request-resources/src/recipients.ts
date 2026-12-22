// SPDX-License-Identifier: EPL-2.0

import type { Employee } from '@hcengineering/contact'
import { AccountRole } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'

export function hasProjectAccess (
  project: Pick<Project, 'private' | 'members'>,
  employee: Pick<Employee, 'active' | 'role' | 'personUuid'>
): boolean {
  if (!employee.active || employee.personUuid === undefined) return false
  const member = project.members.includes(employee.personUuid)
  if (project.private) return member
  return employee.role !== AccountRole.Guest || member
}
