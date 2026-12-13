<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string = ''
  export let shrink: boolean = false
  export let icon: unknown = undefined
  export let selected: boolean = false
  export let split: boolean = false
  export let name: string = ''
  export let float: boolean = false
  export let index: number = 0
  export let color: string = ''
  export let separatorSize: number = 0
  export let short: boolean = false
</script>

<span data-label={label}><slot /></span>
