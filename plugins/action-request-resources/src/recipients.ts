// SPDX-License-Identifier: EPL-2.0

import contact, { type Employee, type Person } from '@hcengineering/contact'
import type { Client, Ref, Space } from '@hcengineering/core'
import tracker, { type Project } from '@hcengineering/tracker'

export function hasProjectAccess (
  project: Pick<Project, 'members'>,
  employee: Pick<Employee, 'active' | 'personUuid'>
): boolean {
  return employee.active && employee.personUuid !== undefined && project.members.includes(employee.personUuid)
}

export interface EligibleRecipients {
  recipients: Array<Ref<Person>>
  excluded: number
}

/** Splits mentioned people into active project members and the number of people who cannot be asked. */
export async function findEligibleRecipients (
  client: Pick<Client, 'findOne' | 'findAll'>,
  space: Ref<Space>,
  mentioned: Array<Ref<Person>>
): Promise<EligibleRecipients> {
  const persons = [...new Set(mentioned)]
  if (persons.length === 0) return { recipients: [], excluded: 0 }

  const [project, employees] = await Promise.all([
    client.findOne(tracker.class.Project, { _id: space as Ref<Project> }),
    client.findAll(contact.mixin.Employee, { _id: { $in: persons as Array<Ref<Employee>> } })
  ])
  const eligible = new Set<Ref<Person>>(
    employees
      .filter((employee) => project !== undefined && hasProjectAccess(project, employee))
      .map((employee) => employee._id)
  )
  const recipients = persons.filter((person) => eligible.has(person))
  return { recipients, excluded: persons.length - recipients.length }
}
