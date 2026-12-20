<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Issue } from '@hcengineering/tracker'

  export let elements: Issue[] = []
</script>

<nav class="parentsNavigator">
  {#each elements as issue (issue._id)}
    <a href={issue.identifier}>{issue.identifier}</a>
  {/each}
</nav>
