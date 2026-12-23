// SPDX-License-Identifier: EPL-2.0

import type { ListColumnLayout } from '@hcengineering/view-resources'
import tracker from '../../../plugin'

// Most cells show an icon or a short value. Other columns move to "Show more" before the title gets narrower than here.
const defaults = {
  priority: 52,
  subissue: 72,
  substatus: 48,
  subkind: 48,
  subtitle: 320,
  [tracker.string.SubIssues]: 64,
  subcomments: 48,
  subattachments: 48,
  labels: 80,
  submilestone: 88,
  subcomponent: 88,
  subdueDate: 128,
  subpredecessors: 104,
  subestimation: 64,
  submodified: 64,
  assignee: 56
}

export const subIssueColumns: Pick<
  ListColumnLayout,
  'defaults' | 'compactWidths' | 'importance' | 'required' | 'flexibleKey' | 'hiddenHeaders'
> = {
  defaults,
  compactWidths: {
    ...defaults,
    priority: 44,
    subissue: 64,
    substatus: 40,
    subkind: 40,
    subtitle: 200,
    assignee: 38
  },
  importance: [
    'subtitle',
    'subissue',
    'substatus',
    'priority',
    'assignee',
    'subdueDate',
    'labels',
    'subestimation',
    tracker.string.SubIssues,
    'subcomments',
    'submilestone',
    'subcomponent',
    'subkind',
    'submodified',
    'subattachments',
    'subpredecessors'
  ],
  required: 3,
  flexibleKey: 'subtitle',
  hiddenHeaders: ['assignee']
}
