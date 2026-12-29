<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest from '@hcengineering/action-request'
  import type { Asset, IntlString } from '@hcengineering/platform'
  import type { Ref } from '@hcengineering/core'
  import { createQuery } from '@hcengineering/presentation'
  import tracker, { type Issue } from '@hcengineering/tracker'
  import { Icon, Label, Loading, ModeSelector, Scroller, resolvedLocationStore } from '@hcengineering/ui'
  import type { IModeSelector } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import ActionRequestRow from './ActionRequestRow.svelte'
  import { matchesNavigatorRequest, type ActionRequestNavigatorMode } from '../queries'
  import { currentPersonRefStore, myOpenActionRequestsStore } from '../stores'

  export let config: Array<[string, IntlString, object]> = []
  export let icon: Asset | undefined = undefined

  const dispatch = createEventDispatcher<{ action: { mode: string } }>()
  const issueQuery = createQuery()
  let issues: Issue[] = []
  let mode: ActionRequestNavigatorMode = 'to-me'
  let modeSelectorProps: IModeSelector | undefined

  $: requestedMode = $resolvedLocationStore.query?.mode
  $: mode = requestedMode === 'from-me' ? 'from-me' : 'to-me'
  $: modeSelectorProps = {
    config,
    mode,
    onChange: (newMode: string) => dispatch('action', { mode: newMode })
  }
  $: currentPerson = $currentPersonRefStore
  $: visibleRequests =
    currentPerson === undefined || currentPerson === null
      ? []
      : $myOpenActionRequestsStore.filter((request) => matchesNavigatorRequest(request, mode, currentPerson))
  $: issueIds = visibleRequests.map((request) => request.attachedTo as Ref<Issue>)
  $: issueQuery.query(tracker.class.Issue, { _id: { $in: issueIds } }, (result) => {
    issues = result
  })
  $: issueById = new Map<string, Issue>(issues.map((issue) => [issue._id, issue]))
</script>

<div class="requests-view">
  <header>
    <div class="title">
      {#if icon}<Icon {icon} size="medium" />{/if}
      <h2><Label label={actionRequest.string.ActionRequests} /></h2>
    </div>
    {#if modeSelectorProps}<ModeSelector kind="subtle" props={modeSelectorProps} />{/if}
  </header>
  <div class="content">
    <Scroller padding="0 1rem 1rem" noFade={false}>
      {#if currentPerson === undefined}
        <Loading />
      {:else if currentPerson === null}
        <div class="empty"><Label label={actionRequest.string.LoadFailed} /></div>
      {:else}
        {#each visibleRequests as request (request._id)}
          {@const issue = issueById.get(request.attachedTo)}
          {#if issue}
            <ActionRequestRow {request} {issue} {currentPerson} showIssue />
          {/if}
        {:else}
          <div class="empty"><Label label={actionRequest.string.NoPersonalRequests} /></div>
        {/each}
      {/if}
    </Scroller>
  </div>
</div>

<style lang="scss">
  .requests-view {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.75rem;
    padding: 1rem;
    border-bottom: 1px solid var(--theme-divider-color);
  }

  .title {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 1.125rem;
  }

  .content {
    flex: 1;
    min-height: 0;
  }

  .empty {
    padding: 2rem 0;
    color: var(--theme-dark-color);
    text-align: center;
  }

  @media (max-width: 480px) {
    header {
      align-items: stretch;
      flex-direction: column;
    }
  }
</style>
