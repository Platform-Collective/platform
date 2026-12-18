//
// Copyright © 2020 Anticrm Platform Contributors.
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
//

import { mergeIds } from '@hcengineering/platform'
import type { IntlString } from '@hcengineering/platform'

import workbench, { workbenchId } from '@hcengineering/workbench'
import { type AnyComponent } from '@hcengineering/ui/src/types'

export default mergeIds(workbenchId, workbench, {
  string: {
    Navigation: '' as IntlString,
    Issues: '' as IntlString,
    Search: '' as IntlString,
    MobileMore: '' as IntlString,
    Account: '' as IntlString,
    Applications: '' as IntlString,
    WorkspaceClock: '' as IntlString,

    More: '' as IntlString,
    Navigator: '' as IntlString,
    CloseNavigator: '' as IntlString,
    SwitchWorkspace: '' as IntlString,
    Tabs: '' as IntlString,
    Delete: '' as IntlString,
    ShowMenu: '' as IntlString,
    HideMenu: '' as IntlString,
    Archived: '' as IntlString,
    Open: '' as IntlString,
    General: '' as IntlString,
    Members: '' as IntlString,
    BrowseSpaces: '' as IntlString,
    AccountDisabled: '' as IntlString,
    AccountDisabledDescr: '' as IntlString,
    HelpAndSupport: '' as IntlString,
    HelpCenter: '' as IntlString,
    KeyboardShortcuts: '' as IntlString,
    Documentation: '' as IntlString,
    OpenPlatformGuide: '' as IntlString,
    AccessWorkspaceSettings: '' as IntlString,
    HowToWorkFaster: '' as IntlString,
    OpenInNewTab: '' as IntlString,
    NewVersionAvailable: '' as IntlString,
    PleaseUpdate: '' as IntlString,
    SessionExpiryWarning: '' as IntlString,
    SessionExpiryWarningDescription: '' as IntlString,
    WorkspaceCreating: '' as IntlString,
    AccessDenied: '' as IntlString,
    Widget: '' as IntlString,
    WidgetPreference: '' as IntlString,
    Tab: '' as IntlString,
    FailedToLoadWorkspaces: '' as IntlString,
    NoWorkspacesFound: '' as IntlString
  },
  component: {
    SpacePanel: '' as AnyComponent,
    Workbench: '' as AnyComponent,
    WorkbenchTabs: '' as AnyComponent
  }
})
