<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getCurrentAccount } from '@hcengineering/core'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/tracker'
  import { Button, Icon, IconCheck, Label, showPopup } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { filterAvailableActions, invokeAction } from '@hcengineering/view-resources'
  import tracker from '../../plugin'

  export let object: Project

  const client = getClient()
  const account = getCurrentAccount().uuid
  const joinActions = client.getModel().findAllSync(view.class.Action, { _id: view.action.Join })
  let joining = false

  $: member = (object.members ?? []).includes(account)
  $: joinAction = member
    ? Promise.resolve(undefined)
    : filterAvailableActions(joinActions, client, object)
        .then(([action]) => action)
        .catch(() => undefined)
</script>

<div class="membership">
  {#if member}
    <span class="member"><Icon icon={IconCheck} size="x-small" /><Label label={tracker.string.ProjectMember} /></span>
  {:else}
    {#await joinAction then action}
      {#if action !== undefined}
        <Button
          label={action.label}
          kind="secondary"
          size="small"
          loading={joining}
          dataId="project-join"
          on:click={async (event) => {
            joining = true
            try {
              await invokeAction(object, event, action)
            } catch {
              showPopup(MessageBox, { label: tracker.string.AllProjects, message: tracker.string.ProjectActionFailed })
            } finally {
              joining = false
            }
          }}
        />
      {/if}
    {/await}
  {/if}
</div>

<style lang="scss">
  .membership,
  .member {
    display: flex;
    align-items: center;
  }
  .membership {
    justify-content: flex-end;
    min-height: 1.75rem;
  }
  .member {
    gap: 0.25rem;
    color: var(--theme-caption-color);
    white-space: nowrap;
  }
</style>
