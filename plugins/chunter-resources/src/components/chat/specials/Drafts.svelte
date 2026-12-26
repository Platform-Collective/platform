<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import activity, { type ActivityMessage } from '@hcengineering/activity'
  import { Analytics } from '@hcengineering/analytics'
  import { type Doc, type Ref } from '@hcengineering/core'
  import { type ChunterSpace } from '@hcengineering/chunter'
  import { onDestroy } from 'svelte'
  import { draftScopeStore, getClient, isCurrentDraftScope, type DraftScope } from '@hcengineering/presentation'
  import { Label, ModernButton, Scroller } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { getObjectLinkId } from '@hcengineering/view-resources'

  import chunter from '../../../plugin'
  import { chatDraftsStore, isChatDraftObject, type ChatDraftTarget } from '../../../chat-drafts'
  import { openChannel, openThreadInSidebar } from '../../../navigation'
  import { getChannelName } from '../../../utils'
  import Header from '../../Header.svelte'

  interface DraftRow {
    draft: ChatDraftTarget
    object: Doc
    title: string
    thread?: Ref<ActivityMessage>
  }

  let rows: DraftRow[] = []
  let generation = 0
  let requested = ''
  let requestedScope: DraftScope | undefined

  onDestroy(() => {
    generation++
  })
  let loaded = false
  let failed = false

  // Content changes do not require another lookup of the same destinations.
  $: void loadRows($draftScopeStore, $chatDraftsStore)

  async function loadRows(scope: DraftScope | undefined, drafts: ChatDraftTarget[]): Promise<void> {
    const signature = JSON.stringify(drafts)
    if (scope === requestedScope && signature === requested) return
    requested = signature
    requestedScope = scope
    const current = ++generation
    rows = []
    loaded = false
    failed = false
    if (scope === undefined || !isCurrentDraftScope(scope)) return
    try {
      const client = getClient()
      const threadIds = drafts.filter((draft) => draft.thread).map((draft) => draft.target as Ref<ActivityMessage>)
      const parents =
        threadIds.length > 0 ? await client.findAll(activity.class.ActivityMessage, { _id: { $in: threadIds } }) : []
      if (current !== generation || !isCurrentDraftScope(scope)) return
      const parentById = new Map(parents.map((parent) => [parent._id as string, parent]))
      const hierarchy = client.getHierarchy()
      const spaceIds = new Set<Ref<ChunterSpace>>()
      for (const draft of drafts) {
        if (draft.thread) {
          const parent = parentById.get(draft.target)
          if (parent !== undefined && hierarchy.isDerived(parent.attachedToClass, chunter.class.ChunterSpace)) {
            spaceIds.add(parent.attachedTo as Ref<ChunterSpace>)
          }
        } else {
          spaceIds.add(draft.target as Ref<ChunterSpace>)
        }
      }
      const spaces =
        spaceIds.size > 0
          ? await client.findAll(chunter.class.ChunterSpace, { _id: { $in: Array.from(spaceIds) } })
          : []
      if (current !== generation || !isCurrentDraftScope(scope)) return
      const spaceById = new Map(spaces.map((space) => [space._id as string, space]))
      const result = await Promise.all(
        drafts.map(async (draft): Promise<DraftRow | undefined> => {
          const parent = draft.thread ? parentById.get(draft.target) : undefined
          if (draft.thread && parent === undefined) return undefined
          const object = spaceById.get(parent?.attachedTo ?? draft.target)
          if (object === undefined || !isChatDraftObject(object, hierarchy)) return undefined
          const title = await getChannelName(object._id, object._class, object)
          return title === undefined ? undefined : { draft, object, title, thread: parent?._id }
        })
      )
      if (current !== generation || !isCurrentDraftScope(scope)) return
      rows = result.filter((row): row is DraftRow => row !== undefined)
      loaded = true
    } catch (error) {
      if (current !== generation || !isCurrentDraftScope(scope)) return
      requested = ''
      failed = true
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
    }
  }

  async function resume(row: DraftRow): Promise<void> {
    const scope = requestedScope
    if (scope === undefined || !isCurrentDraftScope(scope)) return
    try {
      const providers = getClient().getModel().findAllSync(view.mixin.LinkIdProvider, {})
      const id = await getObjectLinkId(providers, row.object._id, row.object._class, row.object)
      if (!isCurrentDraftScope(scope)) return
      if (row.thread !== undefined) {
        await openThreadInSidebar(row.thread, undefined, row.object, undefined, undefined, true, {
          canOpen: () => isCurrentDraftScope(scope),
          keepSpecial: false
        })
      }
      if (isCurrentDraftScope(scope)) openChannel(id, row.object._class, row.thread, true)
    } catch (error) {
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
    }
  }
</script>

<Header icon={view.icon.Edit} intlLabel={chunter.string.Drafts} titleKind="breadcrumbs" />
<Scroller padding=".75rem .5rem">
  <p class="hint"><Label label={chunter.string.DraftsLocal} /></p>
  {#if failed}
    <div class="hint" role="status">
      <ModernButton
        label={chunter.string.RetryDrafts}
        kind="secondary"
        on:click={() => {
          void loadRows($draftScopeStore, $chatDraftsStore)
        }}
      />
    </div>
  {/if}
  {#each rows as row (row.draft.key)}
    <button class="draft-row" data-draft-target={row.draft.target} on:click={() => resume(row)}>
      <span>{row.title}</span>
      {#if row.draft.thread}<span class="hint"><Label label={chunter.string.Thread} /></span>{/if}
    </button>
  {:else}
    {#if loaded}<p class="hint" data-drafts-empty><Label label={chunter.string.NoDrafts} /></p>{/if}
  {/each}
</Scroller>

<style lang="scss">
  .hint {
    color: var(--global-secondary-TextColor);
    padding: var(--spacing-1_5);
  }

  .draft-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: var(--spacing-2);
    border-radius: var(--small-BorderRadius);
    text-align: start;

    &:hover {
      background: var(--global-ui-highlight-BackgroundColor);
    }
  }
</style>
