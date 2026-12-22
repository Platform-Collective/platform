// SPDX-License-Identifier: EPL-2.0
import type { Client } from '@hcengineering/core'
import { getName, type Person } from '@hcengineering/contact'
import { getEmbeddedLabel } from '@hcengineering/platform'
import type { LabelAndProps } from '@hcengineering/ui'
import { getPersonTooltip, type PersonLabelTooltip } from '../..'

/** Describe a person, or the missing one, in a tooltip. Without labels it is the preview of the person. */
export function getPersonLabelTooltip (
  client: Client,
  labels: PersonLabelTooltip | undefined,
  person: Person | null | undefined
): LabelAndProps | undefined {
  if (labels === undefined) return getPersonTooltip(client, person)
  if (person == null) return { label: labels.placeholderLabel, props: labels.props, direction: labels.direction }

  const name = getName(client.getHierarchy(), person)
  return {
    component: labels.component,
    label: labels.personLabel ?? getEmbeddedLabel(name),
    props: labels.props ?? { value: name },
    direction: labels.direction
  }
}
