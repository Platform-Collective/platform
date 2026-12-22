<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { Icon, Label, tooltip } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import type { ProjectIssueSummary } from '../../all-projects-issues'
  import tracker from '../../plugin'

  export let summary: ProjectIssueSummary | undefined = undefined

  $: tooltipLabel =
    summary?.state === 'exact'
      ? tracker.string.TotalIssuesExactTooltip
      : summary?.state === 'hidden'
        ? tracker.string.ProjectIssuesNotVisible
        : summary?.state === 'limited'
          ? tracker.string.IssueMetricsLimited
          : summary?.state === 'error'
            ? tracker.string.IssueSummaryFailed
            : view.string.Loading
</script>

<span class="total-issues" data-testid="project-total-issues" use:tooltip={{ label: tooltipLabel }}>
  <span class="card-label">
    <Icon icon={tracker.icon.Issues} size="small" /><Label label={tracker.string.TotalIssues} />
  </span>
  {#if summary?.state === 'exact'}{summary.count}{:else}–{/if}
</span>

<style lang="scss">
  .total-issues {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.25rem;
    max-width: 100%;
  }
  .card-label {
    display: none;
  }
  :global(.card-details) .card-label {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
</style>
