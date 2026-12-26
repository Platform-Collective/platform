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
  /** The root department. Its holidays apply to a project without a known department. */
  head: Ref<Department>
}

/** The settings of a project the calendar is built from. A legacy `null` counts as not set. */
export interface WorkloadProjectSettings {
  workingDaysConfig?: WorkingDaysConfig | null
  hoursPerDay?: number | null
}

/**
 * Working days, hours per day and public holidays of one project, for {@link resolveWorkloadCalendar}.
 *
 * A project takes the holidays of its holiday department and of every department above it, as the Gantt does. A
 * project without a department, or with a department that is not known, takes the holidays of the root department.
 */
export function resolveWorkloadProjectCalendar (
  project: WorkloadProjectSettings,
  holidays?: WorkloadHolidays
): WorkloadProjectCalendar {
  if (holidays === undefined) return { ...calendarSettings(project), holidays: [] }
  const department = project.workingDaysConfig?.holidayDepartment as Ref<Department> | undefined
  return {
    ...calendarSettings(project),
    holidays: resolveHrHolidays(
      [...holidays.holidays],
      resolveHolidayScope(department, holidays.head, new Map(holidays.departments))
    )
  }
}

/** Working days and hours per day of a project. A missing calendar stays missing, and so does a legacy `null`. */
function calendarSettings (
  project: WorkloadProjectSettings
): Pick<WorkloadProjectCalendar, 'workingDaysConfig' | 'hoursPerDay'> {
  return { workingDaysConfig: project.workingDaysConfig ?? undefined, hoursPerDay: project.hoursPerDay ?? undefined }
}
