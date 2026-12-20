<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc } from '@hcengineering/core'
  import type { AnyComponent } from '@hcengineering/presentation'
  import DocNavLink from '../components/DocNavLink.svelte'

  export let object: Doc | undefined = undefined

  // The issue title presenter links to the issue with these properties.
  const editIssue = 'tracker:component:EditIssue' as AnyComponent
</script>

<DocNavLink {object} component={editIssue} shrink={1} colorInherit noSelect={false}>Issue title</DocNavLink>
