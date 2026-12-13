<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { AttributeModel } from '@hcengineering/view'
  import { createEventDispatcher } from 'svelte'

  export let attributeModel: AttributeModel
  const dispatch = createEventDispatcher<{ resize: number }>()
</script>

<button on:click={() => dispatch('resize', 42)}>{attributeModel.key}</button>
