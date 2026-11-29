<script lang="ts">
  import { Class, Doc, DocumentQuery, Ref, Space, WithLookup } from '@hcengineering/core'
  import {
    IModeSelector,
    ModeSelector,
    SearchInput,
    Header,
    Breadcrumb,
    HeaderAdaptive,
    Icon,
    IconMoreH,
    languageStore
  } from '@hcengineering/ui'
  import { translateCB, type Asset } from '@hcengineering/platform'
  import { ComponentExtensions, getClient } from '@hcengineering/presentation'
  import view, { Viewlet, type ViewletViewAction } from '@hcengineering/view'
  import { getViewletSpecialActions } from '../viewletUtils'
  import ViewletSelector from './ViewletSelector.svelte'
  import FilterButton from './filter/FilterButton.svelte'

  export let space: Ref<Space> | undefined = undefined
  export let _class: Ref<Class<Doc>>
  export let icon: Asset | undefined = undefined
  export let viewlet: WithLookup<Viewlet> | undefined
  export let viewletQuery: DocumentQuery<Viewlet> | undefined = undefined
  export let viewlets: Array<WithLookup<Viewlet>> = []
  export let label: string
  export let search: string
  export let showLabelSelector = false
  export let modeSelectorProps: IModeSelector | undefined = undefined
  export let adaptive: HeaderAdaptive = 'doubleRow'
  export let resultQuery: DocumentQuery<Doc> = {}
  /**
   * When true the consumer's `search` slot replaces the built-in
   * SearchInput + FilterButton. Used by IssuesView in Gantt mode to lift
   * the gantt toolbar controls into row 2 alongside Filter + Lupe. Default
   * false so other viewlets keep the standard search behaviour even when
   * they forward an (otherwise empty) `search` slot upward.
   */
  export let overrideSearch: boolean = false
  /**
   * Forwarded to `Header`. Only set it together with `overrideSearch`: the
   * search group becomes the row's shrink target and is then responsible for
   * collapsing its own content (the Gantt toolbar does that via its "…"
   * overflow popover). Default false — every other consumer keeps the
   * unshrinkable search group it has today.
   */
  export let shrinkSearch: boolean = false

  export let compact = false
  let toolsOpen = false
  let toolsTitle = ''
  $: translateCB(view.string.CustomizeView, {}, $languageStore, (value) => {
    toolsTitle = value
  })
  let scroller: HTMLElement

  $: viewletActions = viewlet != null ? getViewletSpecialActions(getClient(), viewlet) : []

  function setSearchProp(v: string): void {
    search = v
  }
</script>

<!--
  `hideExtra` must also account for `extra-trailing`: Header renders that
  slot INSIDE its own `extra` group (see the `slot="extra"` fragment below),
  so hiding the group would swallow the trailing cluster too. Svelte 4
  registers `$$slots.extra` only for slot content that survives compilation —
  a consumer fragment holding nothing but a comment (IssuesView's `extra`
  slot) compiles away and yields `$$slots.extra === false`. With
  `modeSelectorProps === undefined` (Gantt mode) that hid the whole group and
  with it the Gantt toolbar's fullscreen / more-actions / phone-drawer
  buttons. The condition is only ever WIDENED here: it can turn `hideExtra`
  from true to false, and only for consumers that actually pass an
  `extra-trailing` slot. Header's own `{#if $$slots.extra && !hideExtra}`
  guards stay satisfied because forwarding a slot (`<slot name="extra" />`
  inside the fragment below) always registers `extra` on the Header call
  site, independently of what the outer consumer passes.
-->
<header class="space-header" class:compact class:tools-open={toolsOpen}>
  <Header
    {adaptive}
    overflowExtra
    {shrinkSearch}
    hideActions={!$$slots.actions}
    hideExtra={!$$slots.extra && !$$slots['extra-trailing'] && modeSelectorProps === undefined}
  >
    <svelte:fragment slot="beforeTitle">
      <ViewletSelector bind:viewlet bind:viewlets ignoreFragment viewletQuery={viewletQuery ?? { attachTo: _class }} />
      <slot name="header-tools" />
    </svelte:fragment>

    {#if showLabelSelector}
      <slot name="label_selector" />
    {:else if label}
      <Breadcrumb {icon} title={label} size={'large'} isCurrent />
    {/if}
    {#if $$slots.type_selector}
      <div class="ml-2">
        <slot name="type_selector" />
      </div>
    {/if}

    <svelte:fragment slot="search">
      {#if overrideSearch}
        <!-- Consumer-driven override. Used by IssuesView in Gantt mode to lift
           the gantt toolbar controls (Group-by, Date-Nav, Zoom, Undo/Redo)
           into the SpaceHeader's row 2, alongside Filter + SearchInput.
           The slot props expose the current search value + a setter so the
           consumer can render its own SearchInput while keeping the search
           state owned here. -->
        <slot name="search" {search} setSearch={setSearchProp} />
      {:else}
        <SearchInput bind:value={search} collapsed />
        <FilterButton {_class} {space} />
      {/if}
    </svelte:fragment>
    <svelte:fragment slot="actions">
      {#each viewletActions as action (action._id)}
        <ComponentExtensions
          extension={action.extension}
          props={{
            _class,
            query: resultQuery,
            config: action.config ?? {}
          }}
        />
      {/each}
      <slot name="actions" />
      {#if compact}
        <button
          type="button"
          class="compact-tools-toggle"
          aria-label={toolsTitle}
          aria-expanded={toolsOpen}
          on:click={() => (toolsOpen = !toolsOpen)}><Icon icon={IconMoreH} size="medium" /></button
        >
      {/if}
    </svelte:fragment>
    <svelte:fragment slot="extra">
      <slot name="extra" />
      {#if modeSelectorProps !== undefined}
        <ModeSelector kind={'subtle'} props={modeSelectorProps} />
      {/if}
      <!-- Trailing extra cluster. Lives AFTER the ModeSelector (All/Active/
         Backlog) so consumer-supplied trailing icons (e.g. the Gantt
         Hamburger + Fullscreen) stay at the far right of row 2. -->
      <slot name="extra-trailing" />
    </svelte:fragment>
  </Header>
</header>

<style lang="scss">
  .space-header {
    display: contents;
  }
  .compact-tools-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 44px;
    width: 44px;
    height: 44px;
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
    &:focus-visible {
      outline: 2px solid var(--global-focus-BorderColor);
    }
  }
  .space-header.compact:not(.tools-open) {
    :global(.hulyHeader-buttonsGroup.search),
    :global(.hulyHeader-buttonsGroup.extra),
    :global(.hulyHeader-buttonsGroup.before) {
      display: none;
    }
  }
  .space-header.compact {
    > :global(.hulyHeader-container) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 1rem;
      box-sizing: border-box;
      overflow: visible;
    }
    :global(.hulyHeader-row) {
      display: contents;
    }
    :global(.hulyHeader-titleGroup) {
      grid-row: 1;
      grid-column: 1;
      min-width: 0;
      :global(.overflow-label) {
        white-space: nowrap;
        overflow-wrap: normal;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    }
    :global(.hulyHeader-buttonsGroup) {
      flex-wrap: wrap;
      gap: 0.5rem;
      margin: 0;
      max-width: 100%;
    }
    :global(.hulyHeader-buttonsGroup.actions) {
      grid-row: 1;
      grid-column: 2;
      margin: 0;
    }
    :global(.hulyHeader-buttonsGroup.search) {
      grid-row: 2;
      grid-column: 1 / -1;
      flex-direction: row;
      > :global(:first-child) {
        flex: 1;
        min-width: 0;
      }
    }
    :global(.hulyHeader-buttonsGroup.extra) {
      grid-row: 3;
      grid-column: 1 / -1;
      margin: 0;
      padding: 0;
      overflow: visible;
    }
    :global(.hulyHeader-buttonsGroup.before) {
      grid-row: 4;
      grid-column: 1 / -1;
      margin: 0;
    }
    :global(.switcher-container) {
      flex-wrap: wrap;
      max-width: 100%;
    }
    :global(button),
    :global(input) {
      min-height: 44px;
      max-width: 100%;
      box-sizing: border-box;
    }
    :global(input) {
      font-size: 1rem;
    }
    :global(.overflow-label) {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
