<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import { Label, themeStore, tooltip } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import type { ProjectIssueSummary } from '../../all-projects-issues'
  import type { Project } from '@hcengineering/tracker'
  import tracker from '../../plugin'

  export let summary: ProjectIssueSummary | undefined = undefined
  export let object: Project | undefined = undefined
  export let getIssueSummary: ((project: Project) => ProjectIssueSummary | undefined) | undefined = undefined

  $: value = summary ?? (object === undefined ? undefined : getIssueSummary?.(object))
  $: timestamp = value?.timestamp
  $: date = timestamp === undefined ? undefined : new Date(timestamp)
  $: language = $themeStore.language || undefined
  $: tooltipLabel =
    date !== undefined
      ? getEmbeddedLabel(date.toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }))
      : value?.state === 'hidden'
        ? tracker.string.ProjectIssuesNotVisible
        : value?.state === 'error'
          ? tracker.string.IssueSummaryFailed
          : value?.state === 'exact'
            ? undefined
            : view.string.Loading
</script>

<span class="activity" data-testid="project-last-activity" use:tooltip={{ label: tooltipLabel }}>
  {#if date !== undefined}
    <time datetime={date.toISOString()}>{date.toLocaleDateString(language, { dateStyle: 'medium' })}</time>
  {:else if value?.state === 'exact' && value.count === 0}
    <Label label={tracker.string.NoIssues} />
  {:else}
    –
  {/if}
</span>

<style lang="scss">
  .activity {
    overflow: hidden;
    color: var(--theme-caption-color);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
