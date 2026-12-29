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
  it.each([
    ['public', false],
    ['private', true]
  ] as const)('allows only active project members, including guests, in %s projects', (_visibility, isPrivate) => {
    expect(hasProjectAccess(project(isPrivate), employee())).toBe(false)
    expect(hasProjectAccess(project(isPrivate), employee({ role: AccountRole.Guest }))).toBe(false)
    expect(hasProjectAccess(project(isPrivate, [account]), employee())).toBe(true)
    expect(hasProjectAccess(project(isPrivate, [account]), employee({ role: AccountRole.Guest }))).toBe(true)
  })

  it('rejects inactive members and missing account identities', () => {
    expect(hasProjectAccess(project(false, [account]), employee({ active: false }))).toBe(false)
    expect(hasProjectAccess(project(false, [account]), employee({ personUuid: undefined }))).toBe(false)
  })
})
