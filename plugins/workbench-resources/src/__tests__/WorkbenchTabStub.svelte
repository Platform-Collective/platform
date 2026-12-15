<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string | undefined = undefined
  export let icon: unknown = undefined
</script>

<span data-testid="tab-label">{label ?? ''}</span>
<span data-testid="tab-icon">{String(icon ?? '')}</span>
<slot name="prefix" />
<slot name="postfix" />
