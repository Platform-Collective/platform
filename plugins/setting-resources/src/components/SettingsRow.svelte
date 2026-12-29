<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { generateId } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import { Label } from '@hcengineering/ui'
  import setting from '../plugin'

  export let label: IntlString | undefined = undefined
  export let description: IntlString
  export let scope: IntlString = setting.string.AppliesToWorkspace
  export let labelledBy = `setting-${generateId()}`

  const effectId = `setting-effect-${generateId()}`
  const scopeId = `setting-scope-${generateId()}`
</script>

<div class="setting-row">
  <div class="setting-copy">
    {#if label !== undefined}
      <div class="setting-name" id={labelledBy}><Label {label} /></div>
    {/if}
    <div class="content-dark-color" id={effectId}><Label label={description} /></div>
    <small class="content-dark-color" id={scopeId}><Label label={scope} /></small>
  </div>
  <div class="setting-control">
    <slot {labelledBy} describedBy={`${effectId} ${scopeId}`} />
  </div>
</div>

<style>
  .setting-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 0.5rem 1rem;
    overflow-wrap: anywhere;
  }

  .setting-copy {
    display: flex;
    flex: 1 1 13rem;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }

  .setting-name {
    font-weight: 500;
  }

  .setting-control {
    display: flex;
    justify-content: flex-end;
    margin-inline-start: auto;
    max-width: 100%;
    min-width: 0;
  }
</style>
