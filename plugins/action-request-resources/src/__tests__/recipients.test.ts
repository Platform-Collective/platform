// SPDX-License-Identifier: EPL-2.0

import type { Employee } from '@hcengineering/contact'
import { AccountRole, type AccountUuid } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import { hasProjectAccess } from '../recipients'

const account = 'account' as AccountUuid
const employee = (overrides: Partial<Employee> = {}): Employee =>
  ({ active: true, role: AccountRole.User, personUuid: account, ...overrides }) as unknown as Employee
const project = (isPrivate: boolean, members: AccountUuid[] = []): Pick<Project, 'private' | 'members'> => ({
  private: isPrivate,
  members
})

describe('hasProjectAccess', () => {
  it('allows active users in public projects and project members who are guests', () => {
    expect(hasProjectAccess(project(false), employee())).toBe(true)
    expect(hasProjectAccess(project(false), employee({ role: AccountRole.Guest }))).toBe(false)
    expect(hasProjectAccess(project(false, [account]), employee({ role: AccountRole.Guest }))).toBe(true)
  })

  it('requires membership in private projects for users and guests', () => {
    expect(hasProjectAccess(project(true), employee())).toBe(false)
    expect(hasProjectAccess(project(true, [account]), employee())).toBe(true)
    expect(hasProjectAccess(project(true, [account]), employee({ role: AccountRole.Guest }))).toBe(true)
  })

  it('rejects inactive employees and missing account identities', () => {
    expect(hasProjectAccess(project(false), employee({ active: false }))).toBe(false)
    expect(hasProjectAccess(project(false, [account]), employee({ personUuid: undefined }))).toBe(false)
  })
})
