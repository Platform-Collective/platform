<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getName, type Employee } from '@hcengineering/contact'
  import { Avatar, employeeByIdStore, employeeRefByAccountUuidStore } from '@hcengineering/contact-resources'
  import { notEmpty } from '@hcengineering/core'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { tooltip } from '@hcengineering/ui'
  import type { Project } from '@hcengineering/tracker'
  import tracker from '../../plugin'

  export let object: Project
  export let showCount = true

  const hierarchy = getClient().getHierarchy()
  $: members = (object.members ?? [])
    .map((account) => $employeeRefByAccountUuidStore.get(account))
    .filter(notEmpty)
    .map((ref) => $employeeByIdStore.get(ref))
    .filter((employee): employee is Employee => employee !== undefined)
  $: names = members.map((employee) => getName(hierarchy, employee)).join(', ')
</script>

<div
  class="members"
  data-testid="project-members"
  use:tooltip={{ label: names === '' ? tracker.string.NoProjectMembers : getEmbeddedLabel(names) }}
>
  <div class="avatar-stack" aria-hidden="true">
    {#each members.slice(0, 3) as employee (employee._id)}
      <div class="avatar"><Avatar person={employee} name={employee.name} size="x-small" showStatus={false} /></div>
    {/each}
    {#if members.length > 3}<span class="more">+{members.length - 3}</span>{/if}
  </div>
  {#if showCount}<span class="count">{object.members?.length ?? 0}</span>{/if}
</div>

<style lang="scss">
  .members,
  .avatar-stack {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .members {
    gap: 0.5rem;
  }
  .avatar {
    display: flex;
    flex-shrink: 0;
    border-radius: 50%;
    box-shadow: 0 0 0 1px var(--theme-bg-color);
  }
  .avatar + .avatar,
  .more {
    margin-left: -0.375rem;
  }
  .more {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: var(--theme-button-default);
    color: var(--theme-caption-color);
    font-size: 0.625rem;
  }
  .count {
    color: var(--theme-caption-color);
    white-space: nowrap;
  }
</style>
