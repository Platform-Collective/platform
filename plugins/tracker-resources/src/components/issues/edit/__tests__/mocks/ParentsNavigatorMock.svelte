<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { type Class, type Ref } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import type { Issue } from '@hcengineering/tracker'

  const ISSUE = 'tracker:class:Issue' as Ref<Class<Issue>>

  export let element: { attachedTo?: Ref<Issue> }

  let parent: Issue | undefined = undefined

  // The real navigator resolves the whole chain of parents. One level is enough to tell it apart.
  $: if (element?.attachedTo !== undefined) {
    void getClient()
      .findOne(ISSUE, { _id: element.attachedTo })
      .then((found: Issue | undefined) => {
        parent = found
      })
  }
</script>

<span class="parentsNavigator">{parent?.identifier ?? ''} /</span>
