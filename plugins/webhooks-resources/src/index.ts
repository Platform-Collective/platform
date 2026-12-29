// SPDX-License-Identifier: EPL-2.0
//
// Copyright © 2026 Platform Collective Contributors
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0

// `compile validate` runs tsc, which needs `declare module '*.svelte'` pulled
// into the compilation unit; the rig ships one at this path. Same approach as
// plugins/global-profile-resources and plugins/image-cropper-resources.
import '@hcengineering/platform-rig/profiles/ui/svelte'

import { type Resources } from '@hcengineering/platform'

import WebhooksSettings from './components/WebhooksSettings.svelte'

export default async (): Promise<Resources> => ({
  component: {
    WebhooksSettings
  }
})
