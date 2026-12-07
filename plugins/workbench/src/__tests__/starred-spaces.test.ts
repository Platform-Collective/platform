// SPDX-License-Identifier: EPL-2.0

import core, { type PersonId, type Ref, type Space } from '@hcengineering/core'
import preference, { type SpacePreference } from '@hcengineering/preference'
import { getStarredSpaces } from '../utils'

function space (name: string): Space {
  return {
    _id: name as Ref<Space>,
    _class: core.class.Space,
    space: core.space.Space,
    name,
    description: '',
    archived: false,
    private: true,
    members: [],
    modifiedBy: 'member' as PersonId,
    modifiedOn: 0
  }
}

it('hides archived starred spaces and shows them again after restore', () => {
  const project = space('Project')
  const other = space('Other')
  const star: SpacePreference = {
    _id: 'star' as Ref<SpacePreference>,
    _class: preference.class.SpacePreference,
    space: core.space.Workspace,
    attachedTo: project._id,
    modifiedBy: project.modifiedBy,
    modifiedOn: 0
  }
  const preferences = new Map([[project._id, star]])

  expect(getStarredSpaces([other, project], preferences)).toEqual([project])
  expect(getStarredSpaces([other, { ...project, archived: true }], preferences)).toEqual([])
  expect(getStarredSpaces([other, project], preferences)).toEqual([project])
})
