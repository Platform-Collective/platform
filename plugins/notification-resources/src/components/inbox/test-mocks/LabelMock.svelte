<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: unknown
</script>

<span>{typeof label === 'string' ? label : ''}</span>
