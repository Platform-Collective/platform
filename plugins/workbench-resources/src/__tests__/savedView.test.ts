//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import type { PersonId } from '@hcengineering/core'
import { canOverwriteFilteredView, shouldResetSavedViewOnNavigation } from '../savedView'

const owner = 'owner-id' as PersonId
const other = 'other-id' as PersonId
const path = ['workbench', 'ws', 'tracker', 'project', 'issues']

const savedView = { createdBy: owner, location: { path } }

describe('canOverwriteFilteredView', () => {
  it('allows the creator to overwrite while the saved list is open', () => {
    expect(canOverwriteFilteredView(savedView, [other, owner], [...path], 2)).toBe(true)
  })

  it('denies other users', () => {
    expect(canOverwriteFilteredView(savedView, [other], path, 2)).toBe(false)
  })

  it('denies when another list is open', () => {
    const otherPath = ['workbench', 'ws', 'tracker', 'project', 'components']
    expect(canOverwriteFilteredView(savedView, [owner], otherPath, 2)).toBe(false)
  })

  it('allows the creator to clear all saved filters', () => {
    expect(canOverwriteFilteredView(savedView, [owner], path, 0)).toBe(true)
  })

  it('does not allow another user to clear all saved filters', () => {
    expect(canOverwriteFilteredView(savedView, [other], path, 0)).toBe(false)
  })
})

describe('shouldResetSavedViewOnNavigation', () => {
  const myIssuesView = { createdBy: other, location: { path: ['workbench', 'ws', 'tracker', 'my-issues'] } }

  it('resets when another user\'s saved view of the clicked page is selected', () => {
    expect(shouldResetSavedViewOnNavigation(myIssuesView, 'my-issues', [owner])).toBe(true)
  })

  it('keeps the user\'s own saved view', () => {
    expect(shouldResetSavedViewOnNavigation(myIssuesView, 'my-issues', [other])).toBe(false)
  })

  it('keeps a saved view of a different page', () => {
    expect(shouldResetSavedViewOnNavigation(myIssuesView, 'issues', [owner])).toBe(false)
  })

  it('does nothing without a selected saved view', () => {
    expect(shouldResetSavedViewOnNavigation(undefined, 'my-issues', [owner])).toBe(false)
  })

  it('treats a saved view without creator as foreign', () => {
    const noCreator = { createdBy: undefined as unknown as PersonId, location: myIssuesView.location }
    expect(shouldResetSavedViewOnNavigation(noCreator, 'my-issues', [owner])).toBe(true)
  })
})
