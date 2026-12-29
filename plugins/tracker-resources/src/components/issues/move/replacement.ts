// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import type { Issue, Milestone, Project } from '@hcengineering/tracker'

/** A milestone of the target project, or null to clear the milestone. */
export type MilestoneMoveChoice = Ref<Milestone> | null

/** A choice for a single issue, valid only while the issue still has the source milestone. */
export interface IssueMilestoneChoice {
  source: Ref<Milestone>
  value: MilestoneMoveChoice
}

export type MilestoneChoices = Record<Ref<Milestone>, MilestoneMoveChoice | undefined>
export type IssueMilestoneChoices = Record<Ref<Issue>, IssueMilestoneChoice | undefined>

export interface MissingMilestone {
  ref: Ref<Milestone>
  source: Milestone | undefined
}

/** Two target milestones with the same name are ambiguous, so neither of them is an equivalent. */
function findEquivalent (
  milestones: Milestone[],
  source: Milestone | undefined,
  project: Ref<Project>
): Milestone | undefined {
  if (source === undefined || source.space === project) return source
  const matches = milestones.filter((it) => it.space === project && it.label === source.label)
  return matches.length === 1 ? matches[0] : undefined
}

/** Lists each referenced milestone that has no equivalent in the target project once. */
export function getMissingMoveReplacements (
  references: Array<Ref<Milestone>>,
  milestones: Milestone[],
  project: Ref<Project>
): MissingMilestone[] {
  return Array.from(new Set(references))
    .map((ref) => ({ ref, source: milestones.find((it) => it._id === ref) }))
    .filter(({ source }) => findEquivalent(milestones, source, project) === undefined)
}

/** Returns undefined when the milestone has no equivalent and no valid choice was made. */
export function getMilestoneMoveUpdate (
  milestones: Milestone[],
  source: Ref<Milestone>,
  project: Ref<Project>,
  choice: MilestoneMoveChoice | undefined
): { milestone: Ref<Milestone> | null } | undefined {
  if (choice === null) return { milestone: null }
  const milestone =
    choice !== undefined
      ? milestones.find((it) => it._id === choice && it.space === project)
      : findEquivalent(
          milestones,
          milestones.find((it) => it._id === source),
          project
        )
  return milestone === undefined ? undefined : { milestone: milestone._id }
}
