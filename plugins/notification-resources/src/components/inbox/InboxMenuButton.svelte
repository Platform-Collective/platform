<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
-->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import type { DocNotifyContext } from '@hcengineering/notification'
  import view from '@hcengineering/view'
  import ui, { ButtonMenu, IconMoreV } from '@hcengineering/ui'

  import notification from '../../plugin'
  import { archiveAll, readAll, unreadAll } from '../../utils'

  export let filteredContexts: ReadonlyArray<Ref<DocNotifyContext>> | undefined = undefined

  async function onSelect(id?: 'archive' | 'read' | 'unread'): Promise<void> {
    if (id == null || filteredContexts?.length === 0) return

    if (id === 'archive') {
      await archiveAll(filteredContexts)
    }

    if (id === 'read') {
      await readAll(filteredContexts)
    }

    if (id === 'unread') {
      await unreadAll(filteredContexts)
    }
  }
</script>

<ButtonMenu
  size="small"
  noSelection
  icon={IconMoreV}
  tooltip={{ label: ui.string.MoreActions }}
  items={[
    {
      id: 'read',
      icon: view.icon.Eye,
      label: notification.string.MarkReadAll
    },
    {
      id: 'unread',
      icon: view.icon.EyeCrossed,
      label: notification.string.MarkUnreadAll
    },
    {
      id: 'archive',
      icon: view.icon.CheckCircle,
      label: notification.string.ArchiveAll
    }
  ]}
  on:selected={(ev) => onSelect(ev.detail)}
/>
