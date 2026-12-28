<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import {
    issueFieldHistoryDomain,
    type Issue,
    type IssueFieldHistoryEvent,
    type IssueFieldHistoryField,
    type IssueFieldHistoryResult,
    type IssuePriority
  } from '@hcengineering/tracker'
  import ui, { Button, DatePresenter, Label, Spinner } from '@hcengineering/ui'
  import tracker from '../../plugin'
  import { issuePriorities } from '../../types'

  export let issueId: Ref<Issue>

  const client = getClient()
  const labels: Record<IssueFieldHistoryField, IntlString> = {
    priority: tracker.string.Priority,
    startDate: tracker.string.StartDate,
    dueDate: tracker.string.DueDate,
    estimation: tracker.string.Estimation
  }

  let entries: IssueFieldHistoryEvent[] = []
  let nextCursor: string | undefined
  let loaded = false
  let loading = false
  let unavailable = false
  let requestId = 0

  async function loadPage(cursor?: string): Promise<void> {
    if (cursor !== undefined && loading) return
    const request = ++requestId
    loading = true
    try {
      const result = await client.domainRequest(issueFieldHistoryDomain, {
        issueId,
        ...(cursor === undefined ? {} : { cursor })
      })
      if (request !== requestId) return
      const page = result.value as IssueFieldHistoryResult | undefined
      if (page === undefined || page.unsupported !== undefined || !Array.isArray(page.events)) {
        entries = []
        nextCursor = undefined
        unavailable = true
        return
      }
      entries = cursor === undefined ? page.events : [...entries, ...page.events]
      nextCursor = page.nextCursor !== cursor ? page.nextCursor : undefined
      unavailable = false
    } catch {
      if (request === requestId) unavailable = true
    } finally {
      if (request === requestId) {
        loaded = true
        loading = false
      }
    }
  }

  function priorityLabel(value: number): IntlString | undefined {
    return issuePriorities[value as IssuePriority]?.label
  }

  function loadNextPage(): void {
    void loadPage(nextCursor)
  }

  function onToggle(event: Event): void {
    if (event.currentTarget instanceof HTMLDetailsElement && event.currentTarget.open) {
      void loadPage()
    }
  }
</script>

<details data-id="issue-field-history" on:toggle={onToggle}>
  <summary><Label label={tracker.string.IssueFieldHistory} /></summary>
  {#if unavailable}
    <Label label={tracker.string.IssueFieldHistoryUnavailable} />
  {/if}
  {#if entries.length > 0}
    <ul>
      {#each entries as entry (`${entry.tx}:${entry.field}`)}
        <li>
          <DatePresenter value={entry.modifiedOn} showIcon={false} shouldIgnoreOverdue />
          <Label label={labels[entry.field]} />:
          {#if entry.unknown === true}
            <Label label={tracker.string.IssueFieldHistoryUnavailable} />
          {:else if entry.current == null && entry.delta === undefined}
            —
          {:else if entry.field === 'priority' && typeof entry.current === 'number'}
            {@const label = priorityLabel(entry.current)}
            {#if label !== undefined}
              <Label {label} />
            {/if}
          {:else if entry.field === 'estimation'}
            {#if entry.delta !== undefined && entry.delta > 0}+{/if}<Label
              label={tracker.string.TimeSpendHours}
              params={{ value: entry.delta ?? entry.current }}
            />
          {:else if typeof entry.current === 'number'}
            <DatePresenter value={entry.current} showIcon={false} shouldIgnoreOverdue />
          {:else}
            —
          {/if}
        </li>
      {/each}
    </ul>
  {:else if loaded && !unavailable && !loading && nextCursor === undefined}
    <Label label={ui.string.NoResults} />
  {/if}
  {#if loading}
    <Spinner size="small" />
  {:else if nextCursor !== undefined}
    <Button label={ui.string.ShowMore} kind="ghost" on:click={loadNextPage} />
  {/if}
</details>

<style>
  details {
    margin-block-start: 1rem;
  }

  summary {
    cursor: pointer;
  }

  ul {
    padding-inline-start: 1.25rem;
  }

  li {
    margin-block: 0.25rem;
  }
</style>
