// SPDX-License-Identifier: EPL-2.0

import type { PersonId, Ref } from '@hcengineering/core'
import tracker, { MilestoneStatus, type Milestone, type Project } from '@hcengineering/tracker'
import { getMilestoneMoveUpdate, getMissingMoveReplacements } from '../replacement'

const sourceProject = 'source-project' as Ref<Project>
const targetProject = 'target-project' as Ref<Project>
const sourceId = 'source-milestone' as Ref<Milestone>
const equivalentId = 'equivalent-milestone' as Ref<Milestone>
const duplicateId = 'duplicate-milestone' as Ref<Milestone>
const modifiedBy = 'modified-by' as PersonId

function createMilestone (id: Ref<Milestone>, space: Ref<Project>, label: string): Milestone {
  return {
    _id: id,
    _class: tracker.class.Milestone,
    space,
    label,
    status: MilestoneStatus.Planned,
    comments: 0,
    startDate: null,
    targetDate: 0,
    modifiedOn: 0,
    modifiedBy
  }
}

const source = createMilestone(sourceId, sourceProject, 'Source milestone')
const equivalent = createMilestone(equivalentId, targetProject, source.label)
const duplicate = createMilestone(duplicateId, targetProject, source.label)

describe('getMilestoneMoveUpdate', () => {
  it('requires a choice when no target equivalent exists', () => {
    expect(getMilestoneMoveUpdate([source], sourceId, targetProject, undefined)).toBeUndefined()
  })

  it('keeps a unique target equivalent without requiring a choice', () => {
    expect(getMilestoneMoveUpdate([source, equivalent], sourceId, targetProject, undefined)).toEqual({
      milestone: equivalentId
    })
  })

  it('allows explicitly removing an unmatched milestone', () => {
    expect(getMilestoneMoveUpdate([source], sourceId, targetProject, null)).toEqual({ milestone: null })
  })

  it('allows explicitly replacing an unmatched milestone', () => {
    expect(getMilestoneMoveUpdate([source, equivalent], sourceId, targetProject, equivalentId)).toEqual({
      milestone: equivalentId
    })
  })

  it('requires a choice when duplicate target labels are ambiguous', () => {
    expect(getMilestoneMoveUpdate([source, equivalent, duplicate], sourceId, targetProject, undefined)).toBeUndefined()
  })

  it('uses the explicitly selected milestone when target labels are ambiguous', () => {
    expect(getMilestoneMoveUpdate([source, equivalent, duplicate], sourceId, targetProject, duplicateId)).toEqual({
      milestone: duplicateId
    })
  })

  it('rejects a choice outside the target project', () => {
    expect(getMilestoneMoveUpdate([source, equivalent], sourceId, targetProject, sourceId)).toBeUndefined()
  })

  it('keeps a milestone that already belongs to the target project', () => {
    expect(getMilestoneMoveUpdate([equivalent, duplicate], duplicateId, targetProject, undefined)).toEqual({
      milestone: duplicateId
    })
  })
})

describe('getMissingMoveReplacements', () => {
  it('offers a choice when duplicate target labels are ambiguous', () => {
    expect(getMissingMoveReplacements([sourceId], [source, equivalent, duplicate], targetProject)).toEqual([
      { ref: sourceId, source }
    ])
  })

  it('lists each missing or unknown milestone once', () => {
    const unknownId = 'unknown-milestone' as Ref<Milestone>
    expect(getMissingMoveReplacements([sourceId, sourceId, unknownId], [source], targetProject)).toEqual([
      { ref: sourceId, source },
      { ref: unknownId, source: undefined }
    ])
  })

  it('ignores milestones with a target equivalent', () => {
    expect(getMissingMoveReplacements([sourceId, equivalentId], [source, equivalent], targetProject)).toEqual([])
  })
})
