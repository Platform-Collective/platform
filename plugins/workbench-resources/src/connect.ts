import { getClient as getAccountClient, type WorkspaceLoginInfo } from '@hcengineering/account-client'
import { Analytics } from '@hcengineering/analytics'
import client from '@hcengineering/client'
import contact, { ensureEmployee, setCurrentEmployee, setCurrentEmployeeSpace } from '@hcengineering/contact'
import core, {
  type Account,
  AccountRole,
  type Client,
  ClientConnectEvent,
  concatLink,
  type Person as GlobalPerson,
  isWorkspaceCreating,
  type MeasureMetricsContext,
  metricsToString,
  platformNow,
  pickPrimarySocialId,
  setCurrentAccount,
  type SocialId,
  type Version,
  versionToString,
  SocialIdType,
  type WorkspaceInfoWithStatus
} from '@hcengineering/core'
import login, { loginId, type Pages } from '@hcengineering/login'
import platform, {
  broadcastEvent,
  getMetadata,
  getResource,
  type IntlString,
  OK,
  PlatformEvent,
  setMetadata,
  setPlatformStatus,
  Severity,
  Status,
  type StatusCode,
  translateCB
} from '@hcengineering/platform'
import presentation, {
  decodeTokenPayload,
  loadServerConfig,
  purgeClient,
  purgeCommunicationClient,
  refreshClient,
  refreshCommunicationClient,
  setClient,
  setCommunicationClient,
  setDraftScope,
  setPresentationCookie,
  uiContext,
  upgradeDownloadProgress
} from '@hcengineering/presentation'
import {
  addNotification,
  desktopPlatform,
  getCurrentLocation,
  locationStorageKeyId,
  navigate,
  NotificationSeverity,
  setMetadataLocalStorage,
  themeStore
} from '@hcengineering/ui'
import { get, writable } from 'svelte/store'

import plugin from './plugin'
import { clearOidcSessionExpiryWarning, scheduleOidcSessionExpiryWarning } from './session-expiry'
import { logOut, workspaceCreating } from './utils'
import { WorkbenchEvents } from '@hcengineering/workbench'
import { allowGuestSignUpStore, SimpleNotification } from '@hcengineering/view-resources'

export const error = writable<string | undefined>(undefined)
export const errorActions = writable<ErrorAction[]>([])
export interface ErrorAction {
  label: IntlString
  action: () => void
}
const versionStorageKey = 'last_server_version'

function showOidcSessionExpiryWarning (): void {
  const language = get(themeStore).language
  translateCB(plugin.string.SessionExpiryWarning, {}, language, (title) => {
    translateCB(plugin.string.SessionExpiryWarningDescription, {}, language, (description) => {
      addNotification(
        title,
        description,
        SimpleNotification,
        undefined,
        NotificationSeverity.Warning,
        'oidc-session-expiry'
      )
    })
  })
}

let _token: string | undefined
let _client: Client | undefined
let _clientSet: boolean = false
// Cancels the delayed endpoint check scheduled by the current client, if any.
let cancelPendingEndpointCheck: (() => void) | undefined

export async function disconnect (): Promise<void> {
  setDraftScope()
  clearOidcSessionExpiryWarning()
  cancelPendingEndpointCheck?.()
  if (_client !== undefined) {
    await _client.close()
    _client = undefined
    _clientSet = false
  }
}

const endpointCheckMaxDelayMs = 5000
const endpointCheckTimeoutMs = 10000
const endpointCheckCooldownMs = 30000

function normalizeEndpoint (endpoint: string): string {
  try {
    // URL canonicalizes host casing, default ports and the empty root path, preserving path casing.
    return new URL(endpoint).href
  } catch {
    return endpoint
  }
}

async function withTimeout<T> (promise: Promise<T>, ms: number): Promise<T | undefined> {
  // This only bounds waiting; it does not cancel the underlying request.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined)
        }, ms)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function connect (title: string): Promise<Client | undefined> {
  const ctx = uiContext.newChild('connect', {})
  const loc = getCurrentLocation()
  const wsUrl = loc.path[1]
  if (wsUrl === undefined) {
    const lastLoc = localStorage.getItem(locationStorageKeyId)
    if (lastLoc !== null) {
      const lastLocObj = JSON.parse(lastLoc)
      if (lastLocObj.path !== undefined && lastLocObj.path[0] === loc.path[0]) {
        navigate(lastLocObj)
        return
      }
    } else {
      navigate({
        path: [loginId]
      })
      return
    }
  }

  const selectWorkspace = await getResource(login.function.SelectWorkspace)
  let workspaceLoginInfo: WorkspaceLoginInfo | undefined

  let connectAttempt = 0
  while (true) {
    const selectResult = await ctx.with('select-workspace', {}, async () => await selectWorkspace(wsUrl, null))
    workspaceLoginInfo = selectResult[1] ?? undefined
    if (!selectResult[2]) {
      // Connection error: exponential backoff capped at 10s to avoid request storm when server is down
      connectAttempt++
      const delay = Math.min(500 * 2 ** Math.min(connectAttempt - 1, 5), 10000)
      await new Promise((resolve) => setTimeout(resolve, delay))
      // Abort if user navigated away to another workspace while we were waiting
      if (wsUrl !== getCurrentLocation().path[1]) return
      continue
    }
    connectAttempt = 0

    // OK but unauthorized - we need to login
    if (workspaceLoginInfo == null) {
      console.error(
        `Error selecting workspace ${wsUrl}. There might be something wrong with the token. Please try to log in again.`
      )
      // something went wrong with selecting workspace with the selected token
      await logOut({ sessionRejected: true })
      navigate({ path: [loginId] })
      return
    }
    break
  }

  const token = workspaceLoginInfo.token
  const workspaceUuid = workspaceLoginInfo.workspace
  if (_token !== token) setDraftScope()

  setMetadata(presentation.metadata.Token, workspaceLoginInfo.token)
  setMetadata(presentation.metadata.WorkspaceUuid, workspaceLoginInfo.workspace)
  setMetadata(presentation.metadata.WorkspaceName, workspaceLoginInfo.name ?? workspaceLoginInfo.workspaceUrl)
  setMetadata(presentation.metadata.Endpoint, workspaceLoginInfo.endpoint)

  const fetchWorkspace = await getResource(login.function.FetchWorkspace)

  let workspace: WorkspaceInfoWithStatus | undefined

  while (true) {
    const fetchResult = await ctx.with('fetch-workspace', {}, async () => await fetchWorkspace())

    if (!fetchResult[2]) {
      // Connection error happen, wait and retry
      await new Promise((resolve) => setTimeout(resolve, 1000))
      continue
    }

    workspace = fetchResult[1]
    if (workspace == null) {
      // something went wrong, workspace not exist, redirect to login
      console.error(
        `Error fetching workspace ${wsUrl}. It might no longer exist or be inaccessible. Please try to log in again.`
      )
      navigate({
        path: [loginId]
      })
      return
    }
    break
  }

  setMetadata(presentation.metadata.WorkspaceDataId, workspace.dataId)

  if (isWorkspaceCreating(workspace.mode)) {
    while (true) {
      if (wsUrl !== getCurrentLocation().path[1]) return

      workspaceCreating.set(workspace.processingProgress ?? 0)
      const fetchResult = await ctx.with('fetch-workspace', {}, async () => await fetchWorkspace())
      if (!fetchResult[2]) {
        // Connection error happen, wait and retry
        await new Promise((resolve) => setTimeout(resolve, 1000))
        continue
      }
      workspace = fetchResult[1]

      if (workspace == null) {
        // something went wrong, workspace not exist, redirect to login
        navigate({
          path: [loginId]
        })
        return
      }

      workspaceCreating.set(workspace.processingProgress ?? 0)

      if (!isWorkspaceCreating(workspace.mode)) {
        workspaceCreating.set(-1)
        break
      }

      await new Promise<void>((resolve) => setTimeout(resolve, 1000))
    }
  }

  setPresentationCookie(token, workspaceLoginInfo.workspace)
  setMetadataLocalStorage(login.metadata.LoginEndpoint, workspaceLoginInfo?.endpoint)

  const endpoint = getMetadata(login.metadata.TransactorOverride) ?? workspaceLoginInfo?.endpoint
  const account = workspaceLoginInfo?.account
  if (token == null || endpoint == null || account == null) {
    console.error('Something of the vital auth info is missing. Please try to log in again.')
    const navigateUrl = encodeURIComponent(JSON.stringify(loc))
    navigate({
      path: [loginId],
      query: { navigateUrl }
    })
    return
  }

  let tokenChanged = false
  let lastOnConnectAt = 0

  if (_token !== token && _client !== undefined) {
    _clientSet = false
    clearOidcSessionExpiryWarning()
    cancelPendingEndpointCheck?.()
    // We need to flush all data from memory
    await ctx.with('purge-client', {}, async () => {
      await purgeClient()
      await purgeCommunicationClient()
    })
    await ctx.with('close previous client', {}, async () => {
      await _client?.close()
    })
    _client = undefined
    tokenChanged = true
  }
  if (_client !== undefined) {
    if (_clientSet) setDraftScope(account, workspaceUuid)
    return _client
  }
  _token = token

  const endpointChanged = (info: WorkspaceLoginInfo): boolean =>
    normalizeEndpoint(getMetadata(login.metadata.TransactorOverride) ?? info.endpoint) !== normalizeEndpoint(endpoint)

  // Re-check the workspace endpoint after a reconnect, next to the normal refresh: the old
  // server may still accept connections after the workspace moved to another region.
  // A random delay spreads the account service load when many clients reconnect at once
  // (e.g. after a transactor restart), a time limit drops slow checks, and only one check
  // runs at a time. It uses the account client directly, so a failure never navigates or
  // shows anything. A cooldown after success, failure or timeout bounds repeated checks; reconnects inside it
  // schedule a single delayed check for its end.
  let endpointCheck: Promise<void> | undefined
  let lastEndpointCheckFinishedAt: number | undefined
  let pendingEndpointCheckTimer: ReturnType<typeof setTimeout> | undefined
  cancelPendingEndpointCheck = () => {
    clearTimeout(pendingEndpointCheckTimer)
    pendingEndpointCheckTimer = undefined
  }
  function recheckEndpoint (): void {
    if (endpointCheck !== undefined) return
    if (lastEndpointCheckFinishedAt !== undefined) {
      const remaining = endpointCheckCooldownMs - (Date.now() - lastEndpointCheckFinishedAt)
      if (remaining > 0) {
        // A move right after a check would be missed: run one check when the cooldown ends.
        if (pendingEndpointCheckTimer === undefined) {
          pendingEndpointCheckTimer = setTimeout(() => {
            pendingEndpointCheckTimer = undefined
            recheckEndpoint()
          }, remaining)
        }
        return
      }
    }
    endpointCheck = (async () => {
      try {
        await new Promise((resolve) => setTimeout(resolve, Math.random() * endpointCheckMaxDelayMs))
        const currentToken = getMetadata(presentation.metadata.Token)
        if (currentToken == null) return
        // Disable the retry window; the outer timeout is the only waiting deadline.
        const accountClient = getAccountClient(getMetadata(login.metadata.AccountsUrl), currentToken, 0)
        const info = await withTimeout(accountClient.selectWorkspace(wsUrl), endpointCheckTimeoutMs)
        if (info != null && endpointChanged(info) && wsUrl === getCurrentLocation().path[1]) {
          console.log('endpoint changed, reloading')
          location.reload()
        }
      } catch (err: any) {
        console.warn('Workspace endpoint check failed', err?.message ?? err)
      } finally {
        lastEndpointCheckFinishedAt = Date.now()
        endpointCheck = undefined
      }
    })()
  }

  const clientFactory = await getResource(client.function.GetClient)
  let version: Version | undefined
  const newClient = await ctx.with(
    'create-client',
    {},
    async (ctx) =>
      await clientFactory(token, endpoint, {
        onHello: (serverVersion?: string) => {
          const frontVersion = getMetadata(presentation.metadata.FrontVersion)
          if (
            serverVersion !== undefined &&
            serverVersion !== '' &&
            frontVersion !== undefined &&
            frontVersion !== serverVersion
          ) {
            const reloaded = localStorage.getItem(`versionUpgrade:s${serverVersion}:f${frontVersion}`)
            const isUpgrading = get(upgradeDownloadProgress) >= 0

            if (reloaded === null) {
              localStorage.setItem(`versionUpgrade:s${serverVersion}:f${frontVersion}`, 't')
              // It might have been refreshed manually and download has started - do not reload
              if (!isUpgrading) {
                console.log('reload due to version upgrade')
                location.reload()
              }

              return false
            } else {
              errorActions.set([])
              error.set(`Front version ${frontVersion} is not in sync with server version ${serverVersion}`)

              if (!desktopPlatform || !isUpgrading) {
                setTimeout(() => {
                  // It might be possible that this callback will fire after the user has spent some time
                  // in the upgrade !modal! dialog and clicked upgrade - check again and do not reload
                  if (get(upgradeDownloadProgress) < 0) {
                    console.log('reload due to upgrade download')
                    location.reload()
                  }
                }, 10000)
              }
              // For embedded if the download has started it should download the upgrade and restart the app

              return false
            }
          }

          return true
        },
        onUpgrade: () => {
          console.log('reload due to upgrade')
          location.reload()
        },
        onError: (status: StatusCode) => {
          switch (status) {
            case platform.status.WorkspaceArchived: {
              const selectWorkspace: Pages = 'selectWorkspace'
              navigate({
                path: [loginId, selectWorkspace],
                query: {}
              })
              break
            }
            case platform.status.PasswordExpired: {
              translateCB(login.string.PasswordExpiredDesc, {}, get(themeStore).language, (r) => {
                error.set(r)
                errorActions.set([
                  {
                    label: login.string.SelectWorkspace,
                    action: () => {
                      const selectWorkspace: Pages = 'selectWorkspace'
                      navigate({
                        path: [loginId, selectWorkspace],
                        query: {}
                      })
                    }
                  },
                  {
                    label: login.string.ChangePassword,
                    action: () => {
                      const changePassword: Pages = 'changePassword'
                      navigate({
                        path: [loginId, changePassword],
                        query: {}
                      })
                    }
                  }
                ])
              })
              break
            }
            case platform.status.WorkspaceMigration: {
              translateCB(plugin.string.WorkspaceIsMigrating, {}, get(themeStore).language, (r) => {
                error.set(r)
                errorActions.set([])
                setTimeout(() => {
                  console.log('reload due to migration')
                  location.reload()
                }, 5000)
              })
              break
            }
            case platform.status.Unauthorized: {
              void logOut({ sessionRejected: true }).then(() => {
                navigate({
                  path: [loginId],
                  query: {}
                })
              })
            }
          }
        },
        // We need to refresh all active live queries and clear old queries.
        onConnect: async (event: ClientConnectEvent, data: any): Promise<void> => {
          console.log('WorkbenchClient: onConnect', event)
          if (event === ClientConnectEvent.Maintenance) {
            if (data != null && data.total !== 0) {
              translateCB(plugin.string.ServerUnderMaintenance, {}, get(themeStore).language, (r) => {
                errorActions.set([])
                error.set(`${r} ${Math.floor((100 / data.total) * (data.total - data.toProcess))}%`)
              })
            } else {
              translateCB(plugin.string.ServerUnderMaintenance, {}, get(themeStore).language, (r) => {
                errorActions.set([])
                error.set(r)
              })
            }
            return
          }
          try {
            // Core may report a reconnect as Refresh when transactions changed.
            if (
              (_clientSet && event === ClientConnectEvent.Connected) ||
              event === ClientConnectEvent.Reconnected ||
              event === ClientConnectEvent.Refresh
            ) {
              recheckEndpoint()
            }
            if (event === ClientConnectEvent.Connected || event === ClientConnectEvent.Reconnected) {
              setMetadata(presentation.metadata.SessionId, data)
            }
            const gapMs = lastOnConnectAt === 0 ? 0 : platformNow() - lastOnConnectAt
            lastOnConnectAt = platformNow()
            if ((_clientSet && event === ClientConnectEvent.Connected) || event === ClientConnectEvent.Refresh) {
              console.log('[workbench] refreshClient triggered', { event, tokenChanged, gapMs })
              void ctx.with('refresh client', {}, async () => {
                await refreshClient(tokenChanged, gapMs)
                await refreshCommunicationClient()
              })
              tokenChanged = false
            } else if (event === ClientConnectEvent.Reconnected) {
              console.log('[workbench] reconnected no-refresh (lastTx unchanged)', { gapMs })
              await refreshCommunicationClient()
            }

            if (event === ClientConnectEvent.Upgraded) {
              console.log('reload due to upgrade')
              window.location.reload()
            }

            void (async () => {
              // Without a baseline version (initial connect still in progress) there is nothing to compare.
              if (_client !== undefined && version !== undefined) {
                const client = _client
                const newVersion = await ctx.with(
                  'find-version',
                  {},
                  async () => await client.findOne<Version>(core.class.Version, {})
                )
                console.log('Reconnect Model version', newVersion)

                const currentVersionStr = versionToString(version)
                const reconnectVersionStr = versionToString(newVersion as Version)

                if (currentVersionStr !== reconnectVersionStr) {
                  // It seems upgrade happened
                  console.log('reload due to version mismatch')
                  location.reload()
                  errorActions.set([])
                  error.set(`${currentVersionStr} != ${reconnectVersionStr}`)
                }

                console.log(
                  'Server version',
                  reconnectVersionStr,
                  version !== undefined ? versionToString(version) : ''
                )

                if (reconnectVersionStr !== '' && currentVersionStr !== reconnectVersionStr) {
                  if (typeof sessionStorage !== 'undefined') {
                    if (sessionStorage.getItem(versionStorageKey) !== reconnectVersionStr) {
                      console.log('reload due to version mismatch')
                      sessionStorage.setItem(versionStorageKey, reconnectVersionStr)
                      location.reload()
                    }
                  }
                  error.set(`${currentVersionStr} != ${reconnectVersionStr}`)
                  errorActions.set([])
                }

                const frontUrl = getMetadata(presentation.metadata.FrontUrl) ?? ''
                const currentFrontVersion = getMetadata(presentation.metadata.FrontVersion)
                if (currentFrontVersion !== undefined) {
                  try {
                    const frontConfig = await loadServerConfig(concatLink(frontUrl, '/config.json'))
                    if (frontConfig?.version !== undefined && frontConfig.version !== currentFrontVersion) {
                      console.log('reload due to config version mismatch')
                      location.reload()
                    }
                  } catch (err: any) {
                    // Failed to load server config, reload location
                    console.log('reload due to config loading error')
                    location.reload()
                  }
                }
              }
            })()
          } catch (err) {
            console.error(err)
          }
        },
        ctx,
        onDialTimeout: async () => {
          const newLoginInfo = await ctx.with(
            'select-workspace',
            {},
            async () => (await selectWorkspace(wsUrl, token))[1]
          )
          // As before, also reload when no login info comes back.
          if (newLoginInfo == null || endpointChanged(newLoginInfo)) {
            console.log('endpoint changed, reloading')
            location.reload()
          }
        }
      })
  )

  _client = newClient

  // TODO: should we take the function from some resource like fetchWorkspace/selectWorkspace
  // to remove account client dependency?
  const accountsUrl = getMetadata(login.metadata.AccountsUrl)
  const socialIds: SocialId[] = await getAccountClient(accountsUrl, token).getSocialIds(true)

  const me: Account = {
    uuid: account,
    role: workspaceLoginInfo.role,
    primarySocialId: pickPrimarySocialId(socialIds)._id,
    socialIds: socialIds.map((si) => si._id),
    fullSocialIds: socialIds
  }

  // Ensure employee and social identifiers
  if (workspaceLoginInfo.role !== AccountRole.Admin) {
    const employee = await ensureEmployee(ctx, me, newClient, socialIds, getGlobalPerson)

    if (employee == null) {
      console.log('Failed to ensure employee')
      navigate({
        path: [loginId],
        query: {}
      })
      return
    }

    const space = await newClient.findOne(contact.class.PersonSpace, { person: employee }, { projection: { _id: 1 } })

    setCurrentEmployee(employee)
    if (space !== undefined) {
      setCurrentEmployeeSpace(space._id)
    } else {
      console.error('Failed to find space for employee')
    }
    await setPlatformStatus(OK)
  } else {
    setCurrentEmployee(core.employee.System)
    await setPlatformStatus(new Status(Severity.INFO, platform.status.SystemAccount, {}))
  }

  const hasEmail = (si: SocialId): boolean => {
    return [SocialIdType.EMAIL, SocialIdType.GOOGLE, SocialIdType.GITHUB].some((type) => type === si.type)
  }
  const email = me.fullSocialIds.find((si) => hasEmail(si) && si.isDeleted !== true)?.key
  const socialId = me.fullSocialIds.find((si) => si._id === me.primarySocialId)?.key

  const data: Record<string, any> = {
    social_id: email ?? socialId ?? account,
    primary_social_id: socialId,
    account_uuid: account,
    role: workspaceLoginInfo.role,
    branding: workspace.branding ?? 'unknown'
  }

  const guestRole =
    workspaceLoginInfo.role === AccountRole.ReadOnlyGuest ||
    workspaceLoginInfo.role === AccountRole.DocGuest ||
    workspaceLoginInfo.role === AccountRole.Guest
  if (guestRole) {
    data.visited_workspace = workspace.url
    data.visited_workspace_uuid = workspace.uuid
  } else {
    data.workspace = workspace.url
    data.workspace_uuid = workspace.uuid
  }

  Analytics.setUser(data.social_id, data)
  Analytics.setWorkspace(workspace.url, guestRole)
  Analytics.handleEvent(WorkbenchEvents.Connect)
  console.log('Logged in with account: ', me)
  setCurrentAccount(me)

  allowGuestSignUpStore.set(workspaceLoginInfo.allowGuestSignUp ?? false)

  if (me.role === AccountRole.ReadOnlyGuest) {
    await broadcastEvent(PlatformEvent, new Status(Severity.INFO, platform.status.ReadOnlyAccount, {}))
  } else {
    await broadcastEvent(PlatformEvent, new Status(Severity.INFO, platform.status.RegularAccount, {}))
  }

  try {
    version = await ctx.with(
      'find-model-version',
      {},
      async () => await newClient.findOne<Version>(core.class.Version, {})
    )
    console.log('Model version', version)

    const requiredVersion = getMetadata(presentation.metadata.ModelVersion)
    if (requiredVersion !== undefined && version !== undefined && requiredVersion !== '') {
      console.log('checking min model version', requiredVersion)
      const versionStr = versionToString(version)

      if (version === undefined || requiredVersion !== versionStr) {
        error.set(`${versionStr} => ${requiredVersion}`)
        errorActions.set([])
        return undefined
      }
    }
  } catch (err: any) {
    console.error(err)
    Analytics.handleError(err)
    const requiredVersion = getMetadata(presentation.metadata.ModelVersion)
    console.log('checking min model version', requiredVersion)
    if (requiredVersion !== undefined) {
      error.set(`'unknown' => ${requiredVersion}`)
      errorActions.set([])
      return undefined
    }
  }

  error.set(undefined)
  errorActions.set([])

  // Update window title
  document.title = [wsUrl, title].filter((it) => it).join(' - ')
  _clientSet = true
  await ctx.with('set-client', {}, async () => {
    await setClient(newClient)
    if (_client === newClient && getMetadata(presentation.metadata.Token) === token) {
      setDraftScope(me.uuid, workspaceUuid)
    }
    await setCommunicationClient(newClient)
  })
  scheduleOidcSessionExpiryWarning(decodeTokenPayload(token), showOidcSessionExpiryWarning)
  await ctx.with('broadcast-connected', {}, async () => {
    await broadcastEvent(plugin.event.NotifyConnection, me)
  })
  console.log(metricsToString((ctx as MeasureMetricsContext).metrics, 'connect', 50))
  return newClient
}

async function getGlobalPerson (): Promise<GlobalPerson | undefined> {
  const getPerson = await getResource(login.function.GetPerson)
  const [status, globalPerson] = await getPerson()

  if (status !== OK) {
    console.error('Error getting global person')
    return undefined
  }

  return globalPerson
}
