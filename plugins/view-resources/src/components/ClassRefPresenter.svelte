<!--
// Copyright © 2022 Hardcore Engineering Inc.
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
  import type { Class, Doc, Ref } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Label } from '@hcengineering/ui'
  import { resolveClassRefs } from './ClassRefPresenter.svelte.helpers'

  // An array arrives for ArrOf(TypeRef(<class>)) attributes, for example CardSpace.types.
  export let value: Ref<Class<Doc>> | Array<Ref<Class<Doc>>> | undefined
  export let shrink: boolean = false

  const client = getClient()
  $: classes = resolveClassRefs(client.getModel(), value)
</script>

{#if classes.length > 0}
  <div class="whitespace-nowrap" class:flex-no-shrink={!shrink}>
    {#each classes as _class, i (_class._id)}
      {#if i > 0}<span>,&nbsp;</span>{/if}<Label label={_class.label} />
    {/each}
  </div>
{/if}
