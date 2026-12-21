<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getName, type Employee } from '@hcengineering/contact'
  import { Avatar, employeeByIdStore, employeeRefByAccountUuidStore } from '@hcengineering/contact-resources'
  import { notEmpty } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/tracker'

  export let object: Project

  const hierarchy = getClient().getHierarchy()
  $: owners = (object.owners ?? [])
    .map((account) => $employeeRefByAccountUuidStore.get(account))
    .filter(notEmpty)
    .map((ref) => $employeeByIdStore.get(ref))
    .filter((employee): employee is Employee => employee !== undefined)
</script>

{#if owners.length > 0}
  <div class="owners">
    {#each owners.slice(0, 2) as owner (owner._id)}
      <div class="owner">
        <Avatar person={owner} name={owner.name} size="x-small" showStatus={false} />
        <span class="overflow-label">{getName(hierarchy, owner)}</span>
      </div>
    {/each}
    {#if owners.length > 2}<span>+{owners.length - 2}</span>{/if}
  </div>
{:else}
  <span class="empty">—</span>
{/if}

<style lang="scss">
  .owners,
  .owner {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .owners {
    gap: 0.75rem;
  }
  .owner {
    gap: 0.375rem;
  }
  .empty {
    color: var(--theme-caption-color);
  }
</style>
