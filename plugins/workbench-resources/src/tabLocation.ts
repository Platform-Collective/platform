// SPDX-License-Identifier: EPL-2.0

import { getResource } from '@hcengineering/platform'
import { type Location, type LocationResolver } from '@hcengineering/ui'
import { type Application } from '@hcengineering/workbench'

export async function resolveTabLocation (
  loc: Location,
  app?: Pick<Application, 'locationResolver'>
): Promise<Location> {
  if (app?.locationResolver === undefined) return loc

  const resolver = await getResource<LocationResolver>(app.locationResolver)
  // Tab creation, sync and presenter refreshes only read metadata. Foreground
  // resolvers must not set the active view's access-denied state for these reads.
  return (await resolver(loc, { background: true }))?.loc ?? loc
}
