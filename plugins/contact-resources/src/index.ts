//
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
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
/* eslint-disable @typescript-eslint/no-unused-vars */
import {
  getExternalAvatarUrl,
  getGravatarUrl,
  getName,
  getFieldSearch,
  getNameSearch,
  type AvatarInfo,
  type Channel,
  type Contact,
  type Employee,
  type Person
} from '@hcengineering/contact'
import {
  AccountRole,
  SocialIdType,
  type AccountUuid,
  type Class,
  type Client,
  type Data,
  type DocumentQuery,
  type Ref,
  type RelatedDocument,
  type WithLookup
} from '@hcengineering/core'
import login from '@hcengineering/login'
import { getResource, type IntlString, type Resources } from '@hcengineering/platform'
import {
  MessageBox,
  getBlobRef,
  getClient,
  type ObjectSearchOptions,
  type ObjectSearchResult
} from '@hcengineering/presentation'
import {
  getPlatformAvatarColorByName,
  getPlatformAvatarColorForTextDef,
  getPlatformColorDef,
  getPlatformColors,
  hexColorToNumber,
  showPopup,
  themeStore,
  type AnyComponent,
  type AnySvelteComponent,
  type ColorDefinition,
  type TooltipAlignment
} from '@hcengineering/ui'
import { AggregationManager } from '@hcengineering/view-resources'
import PersonIdArrayEditor from './components/PersonIdArrayEditor.svelte'
import AccountArrayEditor from './components/AccountArrayEditor.svelte'
import AccountBox from './components/AccountBox.svelte'
import AssigneeBox from './components/AssigneeBox.svelte'
import AssigneePopup from './components/AssigneePopup.svelte'
import Avatar from './components/Avatar.svelte'
import AvatarRef from './components/AvatarRef.svelte'
import ChannelFilter from './components/ChannelFilter.svelte'
import ChannelIcon from './components/ChannelIcon.svelte'
import ChannelPanel from './components/ChannelPanel.svelte'
import ChannelPresenter from './components/ChannelPresenter.svelte'
import Channels from './components/Channels.svelte'
import ChannelsDropdown from './components/ChannelsDropdown.svelte'
import ChannelsEditor from './components/ChannelsEditor.svelte'
import ChannelsPresenter from './components/ChannelsPresenter.svelte'
import ChannelsView from './components/ChannelsView.svelte'
import CollaborationUserAvatar from './components/CollaborationUserAvatar.svelte'
import CombineAvatars from './components/CombineAvatars.svelte'
import ContactArrayEditor from './components/ContactArrayEditor.svelte'
import ContactPresenter from './components/ContactPresenter.svelte'
import ContactRefPresenter from './components/ContactRefPresenter.svelte'
import Contacts from './components/Contacts.svelte'
import ContactsTabs from './components/ContactsTabs.svelte'
import CreateEmployee from './components/CreateEmployee.svelte'
import CreateGuest from './components/CreateGuest.svelte'
import CreateOrganization from './components/CreateOrganization.svelte'
import CreatePerson from './components/CreatePerson.svelte'
import DeleteConfirmationPopup from './components/DeleteConfirmationPopup.svelte'
import EditMember from './components/EditMember.svelte'
import EditOrganization from './components/EditOrganization.svelte'
import EditOrganizationPanel from './components/EditOrganizationPanel.svelte'
import EditPerson from './components/EditPerson.svelte'
import EditableAvatar from './components/EditableAvatar.svelte'
import EmployeeArrayEditor from './components/EmployeeArrayEditor.svelte'
import EmployeeBox from './components/EmployeeBox.svelte'
import EmployeeBrowser from './components/EmployeeBrowser.svelte'
import EmployeeEditor from './components/EmployeeEditor.svelte'
import EmployeeFilter from './components/EmployeeFilter.svelte'
import EmployeeFilterValuePresenter from './components/EmployeeFilterValuePresenter.svelte'
import EmployeePresenter from './components/EmployeePresenter.svelte'
import EmployeeRefPresenter from './components/EmployeeRefPresenter.svelte'
import MemberPresenter from './components/MemberPresenter.svelte'
import Members from './components/Members.svelte'
import MembersBox from './components/MembersBox.svelte'
import MembersPresenter from './components/MembersPresenter.svelte'
import MergePersons from './components/MergePersons.svelte'
import OrganizationEditor from './components/OrganizationEditor.svelte'
import OrganizationPresenter from './components/OrganizationPresenter.svelte'
import PersonFilterValuePresenter from './components/PersonFilterValuePresenter.svelte'
import PersonEditor from './components/PersonEditor.svelte'
import PersonIcon from './components/PersonIcon.svelte'
import PersonPresenter from './components/PersonPresenter.svelte'
import SocialIdentityPresenter from './components/SocialIdentityPresenter.svelte'
import PersonIdFilter from './components/PersonIdFilter.svelte'
import PersonRefPresenter from './components/PersonRefPresenter.svelte'
import SelectAvatars from './components/SelectAvatars.svelte'
import SelectUsersPopup from './components/SelectUsersPopup.svelte'
import SocialEditor from './components/SocialEditor.svelte'
import SpaceMembers from './components/SpaceMembers.svelte'
import WorkspaceMemberStatusEditor from './components/WorkspaceMemberStatusEditor.svelte'
import SpaceMembersEditor from './components/SpaceMembersEditor.svelte'
import SystemAvatar from './components/SystemAvatar.svelte'
import UserBox from './components/UserBox.svelte'
import UserBoxItems from './components/UserBoxItems.svelte'
import UserBoxList from './components/UserBoxList.svelte'
import UserDetails from './components/UserDetails.svelte'
import UserInfo from './components/UserInfo.svelte'
import UsersList from './components/UsersList.svelte'
import UsersPopup from './components/UsersPopup.svelte'
import ActivityChannelPresenter from './components/activity/ActivityChannelPresenter.svelte'
import NameChangedActivityMessage from './components/activity/NameChangedActivityMessage.svelte'
import IconAddMember from './components/icons/AddMember.svelte'
import ExpandRightDouble from './components/icons/ExpandRightDouble.svelte'
import IconMembers from './components/icons/Members.svelte'
import ContactNamePresenter from './components/ContactNamePresenter.svelte'
import PersonPreviewProvider from './components/person/PersonPreviewProvider.svelte'
import TranslationSettings from './components/TranslationSettings.svelte'

import { get } from 'svelte/store'
import { getChannelURL, openChannelLink } from './channel-url'
import { canKickEmployee, kickEmployee } from './kick-employee'
import { canMergePersons, canResendInvitation } from './visibilityTester'
import contact from './plugin'
import { getPersonNameQueries } from './person-name-query'
import { rankByName } from './member-search'
import { withDisplayNameFallback } from './employee-search'
import {
  channelIdentifierProvider,
  channelTitleProvider,
  contactTitleProvider,
  employeeByIdStore,
  employeeRefByAccountUuidStore,
  employeeSort,
  filterChannelHasMessagesResult,
  filterChannelHasNewMessagesResult,
  filterChannelInResult,
  filterChannelNinResult,
  getContactFirstName,
  getContactLastName,
  getContactLink,
  getContactName,
  getCurrentEmployeeEmail,
  getCurrentEmployeeName,
  getCurrentEmployeePosition,
  getPersonTooltip,
  grouppingPersonManager,
  hideInactive,
  permissionsStore,
  resolveLocation,
  resolveLocationData
} from './utils'

export * from './utils'
export * from './workspaceMemberStatus'
export { employeeByIdStore } from './utils'
export type * from './assignee'
export * from './translation'
export {
  PersonIdArrayEditor,
  AccountArrayEditor,
  AccountBox,
  AssigneeBox,
  AssigneePopup,
  Avatar,
  AvatarRef,
  Channels,
  ChannelsDropdown,
  ChannelsEditor,
  ChannelsView,
  CombineAvatars,
  ContactPresenter,
  ContactRefPresenter,
  CreateGuest,
  CreateOrganization,
  DeleteConfirmationPopup,
  EditPerson,
  EditableAvatar,
  EmployeeArrayEditor,
  EmployeeBox,
  EmployeeBrowser,
  EmployeeEditor,
  EmployeePresenter,
  EmployeeRefPresenter,
  ExpandRightDouble,
  IconAddMember,
  IconMembers,
  MemberPresenter,
  Members,
  MembersBox,
  MembersPresenter,
  OrganizationPresenter,
  PersonIcon,
  PersonPresenter,
  SocialIdentityPresenter,
  PersonRefPresenter,
  SelectAvatars,
  SelectUsersPopup,
  SpaceMembers,
  WorkspaceMemberStatusEditor,
  SystemAvatar,
  UserBox,
  UserBoxItems,
  UserBoxList,
  UserDetails,
  UserInfo,
  UsersList,
  UsersPopup,
  PersonIdFilter,
  PersonPreviewProvider
}

const toObjectSearchResult = (e: WithLookup<Contact>): ObjectSearchResult => ({
  doc: e,
  title: getName(getClient().getHierarchy(), e),
  icon: Avatar,
  iconProps: { size: 'x-small', avatar: e.avatar },
  component: UserInfo,
  componentProps: { size: 'smaller' }
})

async function queryContact (
  _class: Ref<Class<Contact>>,
  client: Client,
  search: string,
  filter?: { in?: RelatedDocument[], nin?: RelatedDocument[] }
): Promise<ObjectSearchResult[]> {
  const nameSearch = getFieldSearch(client.getHierarchy(), _class, 'name', search)
  const queries: Array<DocumentQuery<Contact>> =
    _class === contact.class.Organization ? [{ name: { $like: nameSearch.like } }] : getPersonNameQueries(search)
  const results = await Promise.all(
    queries.map(async (q) => await doContactQuery(_class, q, filter, client, (it) => nameSearch.matches(it.name)))
  )
  return Array.from(new Map(results.flat().map((result) => [result.doc._id, result])).values()).slice(0, 200)
}

// Promote at most five matching members; additional members can still appear in full-text order.
const memberSearchLimit = 5

function searchMemberEmployees (search: string, filter: ObjectSearchOptions): ObjectSearchResult[] {
  const refByAccount = get(employeeRefByAccountUuidStore)
  const employeeById = get(employeeByIdStore)
  const included = filter.in === undefined ? undefined : new Set(filter.in.map((it) => it._id))
  const excluded = new Set((filter.nin ?? []).map((it) => it._id))
  const employees: Employee[] = []
  for (const account of filter.members ?? []) {
    const ref = refByAccount.get(account)
    const employee = ref === undefined ? undefined : employeeById.get(ref)
    if (employee === undefined || !employee.active) continue
    if (excluded.has(employee._id) || (included !== undefined && !included.has(employee._id))) continue
    employees.push(employee)
  }
  const hierarchy = getClient().getHierarchy()
  return rankByName(employees, search, (it) => [getName(hierarchy, it), it.name], memberSearchLimit).map(
    toObjectSearchResult
  )
}

async function queryEmployee (
  client: Client,
  search: string,
  filter?: ObjectSearchOptions
): Promise<ObjectSearchResult[]> {
  // Members are resolved from the employees already loaded on the client: no server queries.
  if (filter?.members !== undefined) return searchMemberEmployees(search, filter)
  const q1 = await queryContact(contact.mixin.Employee, client, search, filter)
  // The legacy `displayName` queries are a fallback: they run only when the `name` queries found nobody.
  return await withDisplayNameFallback(q1, async () => {
    const nameSearch = getNameSearch(search)
    const displayNameQueries = getPersonNameQueries(search, ' ').map(({ name }) => ({
      displayName: name,
      active: true
    }))
    const displayNameResults = await Promise.all(
      displayNameQueries.map(
        async (q) =>
          await doContactQuery(
            contact.mixin.Employee,
            q,
            { in: filter?.in, nin: filter?.nin },
            client,
            // `displayName` is a legacy Employee field which is no longer part of the type.
            (it) => nameSearch.matches((it as Employee & { displayName?: string }).displayName)
          )
      )
    )
    return Array.from(new Map(displayNameResults.flat().map((result) => [result.doc._id, result])).values()).slice(
      0,
      200
    )
  })
}

async function doContactQuery<T extends Contact> (
  _class: Ref<Class<T>>,
  q: DocumentQuery<T>,
  filter: { in?: RelatedDocument[] | undefined, nin?: RelatedDocument[] | undefined } | undefined,
  client: Client,
  matches: (doc: T) => boolean = () => true
): Promise<ObjectSearchResult[]> {
  if (_class === contact.mixin.Employee) {
    q = { ...q, active: true }
  }
  if (filter?.in !== undefined || filter?.nin !== undefined) {
    q._id = {}
    if (filter.in !== undefined) {
      q._id.$in = filter.in?.map((it) => it._id as Ref<T>)
    }
    if (filter.nin !== undefined) {
      q._id.$nin = filter.nin?.map((it) => it._id as Ref<T>)
    }
  }
  return (await client.findAll(_class, q, { limit: 200 })).filter(matches).map(toObjectSearchResult)
}

async function resendInvite (doc: Person): Promise<void> {
  const client = getClient()
  const emailSocialId = await client.findOne(contact.class.SocialIdentity, {
    attachedTo: doc._id,
    type: SocialIdType.EMAIL
  })
  if (emailSocialId == null) {
    console.error('Cannot find email social id for person', doc._id)
    return
  }

  showPopup(MessageBox, {
    label: contact.string.ResendInvite,
    message: contact.string.ResendInviteDescr,
    action: async () => {
      const _resendInvite = await getResource(login.function.ResendInvite)
      await _resendInvite(emailSocialId?.value, AccountRole.User)
    }
  })
}

async function openChannelURL (doc: Channel): Promise<void> {
  const url = getChannelURL(doc)
  if (url !== undefined) {
    openChannelLink(url)
  }
}

export interface PersonLabelTooltip {
  personLabel?: IntlString
  placeholderLabel?: IntlString
  direction?: TooltipAlignment
  component?: AnySvelteComponent | AnyComponent
  props?: any
}

function getPersonColor (person: Data<WithLookup<AvatarInfo>>, name: string): ColorDefinition {
  const dark = get(themeStore).dark

  if (person.avatarProps?.color !== undefined) {
    if (person.avatarProps?.color?.startsWith('#')) {
      if (person.avatarProps.colorPalette === 'platform') {
        const exact = getPlatformColors(dark).find((it) => it.color === person.avatarProps?.color)
        if (exact !== undefined) {
          return exact
        }
      }
      return getPlatformColorDef(hexColorToNumber(person.avatarProps?.color), dark)
    }
    return getPlatformAvatarColorByName(person.avatarProps?.color, dark)
  }
  return getPlatformAvatarColorForTextDef(name, dark)
}

export default async (): Promise<Resources> => ({
  actionImpl: {
    KickEmployee: kickEmployee,
    OpenChannel: openChannelURL,
    ResendInvite: resendInvite
  },
  activity: {
    NameChangedActivityMessage
  },
  component: {
    CreateGuest,
    ContactArrayEditor,
    PersonEditor,
    OrganizationEditor,
    ContactPresenter,
    ContactRefPresenter,
    PersonRefPresenter,
    PersonPresenter,
    OrganizationPresenter,
    ChannelsPresenter,
    CreatePerson,
    CollaborationUserAvatar,
    CreateOrganization,
    EditPerson,
    EditOrganization,
    SocialEditor,
    Contacts,
    ContactsTabs,
    EmployeePresenter,
    EmployeeRefPresenter,
    Members,
    MemberPresenter,
    MembersPresenter,
    EditMember,
    EmployeeArrayEditor,
    EmployeeEditor,
    CreateEmployee,
    PersonIdArrayEditor,
    AccountArrayEditor,
    ChannelFilter,
    MergePersons,
    Avatar,
    AvatarRef,
    UserBoxList,
    ChannelPresenter,
    ChannelPanel,
    ActivityChannelPresenter,
    SpaceMembers,
    SelectAvatars,
    UserBoxItems,
    EmployeeFilter,
    EmployeeFilterValuePresenter,
    PersonFilterValuePresenter,
    DeleteConfirmationPopup,
    PersonIcon,
    EditOrganizationPanel,
    ChannelIcon,
    SpaceMembersEditor,
    ContactNamePresenter,
    PersonIdFilter,
    AssigneePopup,
    TranslationSettings,
    SocialIdentityPresenter,
    WorkspaceMemberStatusEditor
  },
  completion: {
    EmployeeQuery: async (client: Client, query: string, filter?: ObjectSearchOptions) =>
      await queryEmployee(client, query, filter),
    PersonQuery: async (client: Client, query: string, filter?: { in?: RelatedDocument[], nin?: RelatedDocument[] }) =>
      await queryContact(contact.class.Person, client, query, filter),
    OrganizationQuery: async (
      client: Client,
      query: string,
      filter?: { in?: RelatedDocument[], nin?: RelatedDocument[] }
    ) => await queryContact(contact.class.Organization, client, query, filter)
  },
  function: {
    GetFileUrl: async (person: Data<WithLookup<AvatarInfo>>, name: string, width: number) => {
      if (person.avatar == null) {
        return {
          color: getPersonColor(person, name)
        }
      }
      const blobRef = await getBlobRef(person.avatar, undefined, width)
      return {
        url: blobRef.src,
        srcSet: blobRef.srcset,
        color: getPersonColor(person, name)
      }
    },
    GetGravatarUrl: async (person: Data<WithLookup<AvatarInfo>>, name: string, width: number = 64) => ({
      url: person.avatarProps?.url !== undefined ? getGravatarUrl(person.avatarProps?.url, width) : undefined,
      srcSet:
        person.avatarProps?.url !== undefined
          ? `${getGravatarUrl(person.avatarProps?.url, width)} 1x, ${getGravatarUrl(person.avatarProps?.url, width * 2)} 2x`
          : undefined,
      color: getPersonColor(person, name)
    }),
    GetColorUrl: async (person: Data<WithLookup<AvatarInfo>>, name: string) => ({
      color: getPersonColor(person, name)
    }),
    GetExternalUrl: async (person: Data<WithLookup<AvatarInfo>>, name: string) => ({
      color: getPersonColor(person, name),
      url: getExternalAvatarUrl(person)
    }),
    EmployeeSort: employeeSort,
    FilterChannelInResult: filterChannelInResult,
    FilterChannelNinResult: filterChannelNinResult,
    FilterChannelHasMessagesResult: filterChannelHasMessagesResult,
    FilterChannelHasNewMessagesResult: filterChannelHasNewMessagesResult,
    GetCurrentEmployeeName: getCurrentEmployeeName,
    GetCurrentEmployeeEmail: getCurrentEmployeeEmail,
    GetCurrentEmployeePosition: getCurrentEmployeePosition,
    GetContactName: getContactName,
    GetContactFirstName: getContactFirstName,
    GetContactLastName: getContactLastName,
    GetContactLink: getContactLink,
    ContactTitleProvider: contactTitleProvider,
    PersonTooltipProvider: getPersonTooltip,
    ChannelTitleProvider: channelTitleProvider,
    ChannelIdentifierProvider: channelIdentifierProvider,
    CanResendInvitation: canResendInvitation,
    CanKickEmployee: canKickEmployee,
    CanMergePersons: canMergePersons,
    HideInactive: hideInactive
  },
  resolver: {
    Location: resolveLocation,
    LocationData: resolveLocationData
  },
  aggregation: {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    CreatePersonAggregationManager: AggregationManager.create,
    GrouppingPersonManager: grouppingPersonManager
  },
  store: {
    Permissions: permissionsStore
  }
})
