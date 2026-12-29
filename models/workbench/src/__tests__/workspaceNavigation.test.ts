// SPDX-License-Identifier: EPL-2.0

import { Builder } from '@hcengineering/model'
import workbench, { DOMAIN_WORKSPACE_NAVIGATION } from '@hcengineering/workbench'

import { TWorkspaceNavigation } from '..'

describe('WorkspaceNavigation model', () => {
  it('is stored in its workspace domain', () => {
    const builder = new Builder()
    builder.createModel(TWorkspaceNavigation)
    expect(builder.hierarchy.getDomain(workbench.class.WorkspaceNavigation)).toBe(DOMAIN_WORKSPACE_NAVIGATION)
  })
})
