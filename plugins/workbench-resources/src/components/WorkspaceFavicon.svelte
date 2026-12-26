<!-- Copyright © 2026 Huly Contributors. Licensed under the Eclipse Public License, Version 2.0. -->
<script lang="ts">
  import { getMetadata } from '@hcengineering/platform'
  import {
    createQuery,
    createWorkspaceFavicon,
    createWorkspaceTheme,
    getFileUrl,
    withBlobVersion
  } from '@hcengineering/presentation'
  import setting, { type WorkspaceSetting } from '@hcengineering/setting'
  import { setWorkspaceDateNotation } from '@hcengineering/ui'
  import { onMount } from 'svelte'

  let workspaceSetting: WorkspaceSetting | undefined
  let settingsLoaded = false
  let favicon: ReturnType<typeof createWorkspaceFavicon> | undefined
  let theme: ReturnType<typeof createWorkspaceTheme> | undefined
  const themes = getMetadata(setting.metadata.WorkspaceThemes)
  const query = createQuery()
  query.query(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting }, (result) => {
    workspaceSetting = result[0]
    setWorkspaceDateNotation(workspaceSetting?.dateNotation)
    settingsLoaded = true
  })
  // The logo blob key never changes, so version the URL by modifiedOn to pick up a new logo.
  $: logoUrl =
    workspaceSetting?.icon != null
      ? withBlobVersion(getFileUrl(workspaceSetting.icon), workspaceSetting.modifiedOn)
      : undefined
  $: if (settingsLoaded) {
    void favicon?.update(logoUrl, workspaceSetting?.identificationColor, {
      syncLogo: workspaceSetting?.syncWorkspaceLogo === true,
      showColor: workspaceSetting?.identificationColorEnabled === true
    })
    theme?.update(themes, workspaceSetting?.theme)
  }

  onMount(() => {
    favicon = createWorkspaceFavicon()
    theme = createWorkspaceTheme()
    return (): void => {
      setWorkspaceDateNotation(undefined)
      favicon?.dispose()
      theme?.dispose()
    }
  })
</script>
