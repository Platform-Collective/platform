<script lang="ts">
  import { Ref, Space } from '@hcengineering/core'
  import { Label, Button, Component, IconBack, IconClose } from '@hcengineering/ui'
  import board from '../plugin'
  import { createQuery } from '@hcengineering/presentation'
  import { MenuPage } from '@hcengineering/board'
  import { createEventDispatcher } from 'svelte'

  export let currentSpace: Ref<Space> | undefined

  export let showLists = false

  const dispatch = createEventDispatcher()
  let currentPageId = showLists ? board.menuPageId.Archive : board.menuPageId.Main
  let trace: string[] = showLists ? [board.menuPageId.Main] : []
  let page: MenuPage
  const query = createQuery()
  $: query.query(board.class.MenuPage, { pageId: currentPageId }, (result) => {
    ;[page] = result
  })
  function setKey(e: CustomEvent) {
    showLists = false
    trace = [currentPageId, ...trace]
    currentPageId = e.detail
  }
  function onBack() {
    showLists = false
    ;[currentPageId = board.menuPageId.Main, ...trace] = trace
  }
</script>

{#if page}
  <section class="board-menu">
    <div class="ac-header flex-between w-full divide">
      {#if trace.length}
        <Button icon={IconBack} kind="ghost" size="x-large" on:click={onBack} />
      {:else}
        <div class="ml-12" />
      {/if}
      <div class="flex-center fs-title">
        <Label label={page.label} />
      </div>
      <Button
        icon={IconClose}
        kind="ghost"
        size="x-large"
        on:click={() => {
          dispatch('close')
        }}
      />
    </div>
    {#if currentSpace}
      <div class="vScroll mb-4">
        <Component
          is={page.component}
          props={showLists && page.pageId === board.menuPageId.Archive
            ? { space: currentSpace, showLists }
            : { space: currentSpace }}
          on:change={setKey}
        />
      </div>
    {/if}
  </section>
{/if}

<style lang="scss">
  .board-menu {
    display: flex;
    flex-direction: column;
    width: min(24rem, calc(100vw - 2rem));
    max-height: min(40rem, calc(100dvh - 2rem));
    overflow: hidden;
    border-radius: 0.5rem;
    color: var(--theme-content-color);
    background-color: var(--theme-popup-color);
    box-shadow: var(--theme-popup-shadow);
  }
</style>
