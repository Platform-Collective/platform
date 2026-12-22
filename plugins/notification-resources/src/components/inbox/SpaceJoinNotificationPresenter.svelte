<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { SpaceJoinNotification } from '@hcengineering/notification'
  import CommonInboxNotificationPresenter from './CommonInboxNotificationPresenter.svelte'

  export let value: SpaceJoinNotification
</script>

<CommonInboxNotificationPresenter value={{ ...value, props: value.intlParams ?? value.props }} on:click />
