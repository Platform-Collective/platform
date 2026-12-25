// SPDX-License-Identifier: EPL-2.0

import { concatLink, type Doc, type Hierarchy } from '@hcengineering/core'
import { getMetadata } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import { locationToUrl, type AnyComponent } from '@hcengineering/ui'
import view from '../plugin'
import { getObjectLinkFragment } from '../utils'

/** Absolute href of a document panel, with the same link providers and fallbacks as DocNavLink. */
export async function getHref (
  hierarchy: Hierarchy,
  object: Doc,
  props: Record<string, unknown>,
  component: AnyComponent,
  query?: Record<string, string>
): Promise<string> {
  const loc = await getObjectLinkFragment(hierarchy, object, props, component)
  const frontUrl = getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin
  const href = concatLink(frontUrl, locationToUrl(loc))
  return query !== undefined ? `${href}?${new URLSearchParams(query).toString()}` : href
}
