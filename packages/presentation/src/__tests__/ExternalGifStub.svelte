<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  // Stands in for the click-to-load GIF, which needs the UI package; exposes the source it receives.
  export let src: string
  export let alt: string | undefined = undefined
</script>

<img {src} {alt} />
