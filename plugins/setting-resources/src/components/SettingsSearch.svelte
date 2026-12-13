<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { SearchInput } from '@hcengineering/ui'
  import plugin from '../plugin'

  export let query: string | undefined = ''
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="settings-search"
  on:keydown={(evt): void => {
    if (evt.key === 'Escape' && query !== undefined && query !== '') {
      evt.stopPropagation()
      query = ''
    }
  }}
>
  <SearchInput bind:value={query} delay={0} width="100%" placeholder={plugin.string.SearchSettings} />
</div>

<style lang="scss">
  .settings-search {
    display: flex;
    flex-shrink: 0;
    padding: var(--spacing-1) var(--spacing-2);
  }
</style>
