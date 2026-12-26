<!--
// Copyright © 2022, 2023 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import core, { IdMap, Ref, SortingOrder, StatusCategory, WithLookup, toIdMap } from '@hcengineering/core'
  import { NavLink, createQuery, getClient } from '@hcengineering/presentation'
  import task from '@hcengineering/task'
  import { Issue, IssueStatus } from '@hcengineering/tracker'
  import {
    Icon,
    IconDetails,
    IconForward,
    SelectPopup,
    Spinner,
    getPlatformColorDef,
    navigate,
    themeStore,
    tooltip
  } from '@hcengineering/ui'
  import { restrictionStore, statusStore } from '@hcengineering/view-resources'
  import { generateIssueShortLink, issueLinkFragmentProvider } from '../../../issues'
  import tracker from '../../../plugin'
  import { listIssueStatusOrder } from '../../../utils'
  import IssueStatusIcon from '../IssueStatusIcon.svelte'

  export let issue: WithLookup<Issue>
  export let showAncestors: boolean = true
  $: parentIssueId = issue.attachedTo !== tracker.ids.NoParent ? issue.attachedTo : undefined
  $: parentIds = getParentIds(issue, showAncestors)
  let loadedParents: IdMap<Issue> = new Map()
  $: parentIssue = parentIssueId !== undefined ? loadedParents.get(parentIssueId) : undefined
  // The current chain selects the links, so parents loaded for a previous chain stay hidden.
  $: parentIssues = parentIds.flatMap((id) => loadedParents.get(id) ?? []).reverse()

  const subIssuesQuery = createQuery()
  const parentsQuery = createQuery()
  const client = getClient()

  let subIssues: WithLookup<Issue>[] | undefined
  let subIssuesElement: Element

  async function openIssue(target: Issue) {
    if (target._id !== issue._id) {
      const loc = await issueLinkFragmentProvider(target)
      navigate(loc)
    }
  }

  function openSubIssue(target: Ref<Issue>) {
    const subIssue = subIssues?.find((p) => p._id === target)
    if (subIssue !== undefined) {
      void openIssue(subIssue)
    }
  }

  // Nearest parent first, as in `Issue.parents`.
  function getParentIds(currentIssue: Issue, includeAncestors: boolean): Array<Ref<Issue>> {
    const directParent = currentIssue.attachedTo
    if (directParent === tracker.ids.NoParent) return []

    const chain = (currentIssue.parents ?? []).map((parent) => parent.parentId)
    // The server refreshes `parents` after a move. Until then it describes the previous parent.
    if (!includeAncestors || chain[0] !== directParent) return [directParent]
    return Array.from(new Set(chain)).filter((id) => id !== currentIssue._id)
  }

  $: areSubIssuesLoading = !subIssues
  $: if (parentIssueId) {
    subIssuesQuery.query(
      tracker.class.Issue,
      { attachedTo: parentIssueId },
      (res) => {
        subIssues = res
      },
      {
        sort: { modifiedOn: SortingOrder.Descending },
        lookup: {
          status: [tracker.class.IssueStatus, { category: core.class.StatusCategory }]
        }
      }
    )
    parentsQuery.query(tracker.class.Issue, { _id: { $in: parentIds } }, (res) => {
      loadedParents = toIdMap(res)
    })
  } else {
    subIssuesQuery.unsubscribe()
    parentsQuery.unsubscribe()
    loadedParents = new Map()
    subIssues = []
  }

  $: parentStatus = parentIssue ? $statusStore.byId.get(parentIssue.status) : undefined

  let categories: IdMap<StatusCategory> = new Map()

  client.findAll(core.class.StatusCategory, {}).then((res) => {
    categories = toIdMap(res)
  })

  let sortedSubIssues: WithLookup<Issue>[] = []

  $: {
    if (subIssues !== undefined) {
      subIssues.sort((a, b) => {
        const aStatus = $statusStore.byId.get(a.status)
        const bStatus = $statusStore.byId.get(b.status)
        const res =
          listIssueStatusOrder.indexOf(aStatus?.category ?? task.statusCategory.UnStarted) -
          listIssueStatusOrder.indexOf(bStatus?.category ?? task.statusCategory.UnStarted)
        return res
      })
      sortedSubIssues = subIssues ?? []
    }
  }

  $: subIssueValue = sortedSubIssues.map((iss) => {
    const status = iss.$lookup?.status as WithLookup<IssueStatus> | undefined
    const icon = status?.$lookup?.category?.icon
    const color = status?.color ?? status?.$lookup?.category?.color

    const c = $statusStore.byId.get(iss.status)?.category
    const category = c !== undefined ? categories.get(c) : undefined

    return {
      id: iss._id,
      icon,
      isSelected: iss._id === issue._id,
      text: `${iss.identifier} ${iss.title}`,
      ...(color !== undefined ? { iconColor: getPlatformColorDef(color, $themeStore.dark).icon } : undefined),
      category:
        category !== undefined
          ? {
              label: category.label,
              icon: category.icon
            }
          : undefined
    }
  })
</script>

{#if parentIssue}
  <div class="flex root">
    {#each parentIssues as parent (parent._id)}
      <div class="item parent" use:tooltip={{ label: tracker.string.OpenParent, direction: 'bottom' }}>
        <NavLink
          href={generateIssueShortLink(parent.identifier)}
          disabled={$restrictionStore.disableNavigation}
          inline
          noUnderline
          colorInherit
        >
          <span class="flex-center parent-issue">
            {#if parent._id === parentIssue._id && parentStatus}
              <div class="pr-2">
                <IssueStatusIcon space={parent.space} taskType={parent.kind} value={parentStatus} size="small" />
              </div>
            {/if}
            <span class="overflow-label flex-no-shrink mr-2">{parent.identifier}</span>
            <span class="overflow-label issue-title">{parent.title}</span>
          </span>
        </NavLink>
      </div>
    {/each}

    <div class="item">
      {#if areSubIssuesLoading}
        <div class="flex-center spinner">
          <Spinner size="small" />
        </div>
      {:else}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <div
          bind:this={subIssuesElement}
          class="flex-center sub-issues cursor-pointer"
          use:tooltip={{
            component: SelectPopup,
            props: {
              value: subIssueValue,
              onSelect: openSubIssue,
              showShadow: false,
              width: 'large'
            }
          }}
        >
          <span class="overflow-label">{subIssues?.length}</span>
          <div class="ml-2">
            <!-- TODO: fix icon -->
            <Icon icon={IconDetails} size="small" />
          </div>
          <div class="ml-1-5">
            <Icon icon={IconForward} size="small" />
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style lang="scss">
  $padding: 0.375rem 0.75rem;
  $border: 1px solid var(--button-border-color);

  .root {
    flex-wrap: wrap;
    min-width: 0;
    max-width: fit-content;
    // Hides the separator of the first link on a wrapped line.
    overflow: hidden;
    line-height: 150%;
    border: $border;
    border-radius: 0.25rem;
    box-shadow: var(--primary-shadow);

    .item {
      position: relative;

      &:not(:first-child)::before {
        position: absolute;
        content: '';
        border-left: $border;
        inset: 0.375rem auto 0.375rem -1px;
      }
    }

    // Long titles are shortened first. The links wrap once a line has no room for this width.
    .parent {
      flex: 1 1 9rem;
      min-width: 0;
      max-width: max-content;

      // The row clips an outline that is drawn outside the link.
      :global(a:focus-visible) {
        outline: 2px solid var(--global-focus-BorderColor);
        outline-offset: -2px;
      }
    }
  }

  .spinner {
    padding: $padding;
    height: 100%;
  }

  .parent-issue {
    min-width: 0;
    padding: $padding;

    .issue-title {
      color: var(--accent-color);
      transition: color 0.15s;
    }

    &:hover .issue-title {
      color: var(--caption-color);
    }
    &:active .issue-title {
      color: var(--accent-color);
    }
  }

  .sub-issues {
    padding: $padding;
    color: var(--content-color);
    transition: color 0.15s;

    &:hover {
      color: var(--caption-color);
    }
    &:active {
      color: var(--accent-color);
    }
  }
</style>
