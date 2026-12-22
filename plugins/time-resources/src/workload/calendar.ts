// SPDX-License-Identifier: EPL-2.0

import type { Department, PublicHoliday } from '@hcengineering/hr'
import type { Ref } from '@hcengineering/core'
import type { WorkingDaysConfig } from '@hcengineering/tracker'
import { resolveHolidayScope, resolveHrHolidays } from '@hcengineering/tracker-resources'
import type { WorkloadProjectCalendar } from './calc'

/** Public holidays the way the server returned them, with the departments they belong to. */
export interface WorkloadHolidays {
  /** Every department the account may read, by id. */
  departments: ReadonlyMap<Ref<Department>, Department>
  /** Every public holiday the account may read. */
  holidays: readonly PublicHoliday[]
  /** The root department. Its holidays apply to a project without a department and to several projects together. */
  head: Ref<Department>
}

/** The settings of a project the calendars are built from. A legacy `null` counts as not set. */
export interface WorkloadProjectSettings {
  workingDaysConfig?: WorkingDaysConfig | null
  hoursPerDay?: number | null
}

export interface WorkloadCalendars {
  /** Calendar of each project, in the order of the projects. */
  calendars: WorkloadProjectCalendar[]
  /** Public holidays of the root department. */
  rootHolidays: number[]
}

/**
 * Working days, hours per day and public holidays of each project, for {@link resolveWorkloadCalendar}.
 *
 * A project takes the holidays of its holiday department and of every department above it, as the Gantt does. A
 * project without a department, or with a department that is not known, takes the holidays of the root department.
 * Without holidays no project has any.
 */
export function resolveWorkloadCalendars (
  projects: readonly WorkloadProjectSettings[],
  holidays?: WorkloadHolidays
): WorkloadCalendars {
  if (holidays === undefined) {
    return {
      calendars: projects.map((project) => ({ ...calendarSettings(project), holidays: [] })),
      rootHolidays: []
    }
  }
  const departments = new Map(holidays.departments)
  const rootScope = new Set<Ref<Department>>([holidays.head])
  return {
    calendars: projects.map((project) => {
      const department = project.workingDaysConfig?.holidayDepartment as Ref<Department> | undefined
      return {
        ...calendarSettings(project),
        holidays: resolveHrHolidays([...holidays.holidays], resolveHolidayScope(department, holidays.head, departments))
      }
    }),
    rootHolidays: resolveHrHolidays([...holidays.holidays], rootScope)
  }
}

/** Working days and hours per day of a project. A missing calendar stays missing, and so does a legacy `null`. */
function calendarSettings (
  project: WorkloadProjectSettings
): Pick<WorkloadProjectCalendar, 'workingDaysConfig' | 'hoursPerDay'> {
  return { workingDaysConfig: project.workingDaysConfig ?? undefined, hoursPerDay: project.hoursPerDay ?? undefined }
}
