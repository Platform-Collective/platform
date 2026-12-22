<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let text: string | undefined = undefined
  export let header: unknown = undefined
</script>

<button type="button" class="common-notification" on:click>
  <span class="header">{typeof header === 'string' ? header : ''}</span>
  <span class="message">{text ?? ''}</span>
</button>
