# Authentication providers

## OpenID Connect

OpenID Connect is enabled when `OPENID_CLIENT_ID`, `OPENID_CLIENT_SECRET`, and
`OPENID_ISSUER` are set. `OPENID_DISPLAY_NAME` optionally changes the provider
name shown on the login page.

The following optional settings control OpenID Connect access and email
linking:

- `OPENID_ALLOWED_GROUPS` is a comma-separated allowlist matched against the
  `groups` claim of the ID token (for example group names or group object IDs,
  depending on what the identity provider emits). Matching is
  case-insensitive and ignores surrounding whitespace. When unset or empty, no
  group restriction is applied. When set, a missing `groups` ID-token claim, or
  a group overage indication (`_claim_names`, `_claim_sources`, or
  `hasgroups`, as emitted by Microsoft Entra ID for users with many groups),
  denies access. Group overage is fail-closed; resolving it through Microsoft
  Graph is not supported by this provider.
- `OPENID_ALLOWED_GROUPS=auto` derives the allowlist from all valid
  `OPENID_ROLE_GROUPS` rules, so the group list does not have to be repeated.
  If no valid resolved role rule remains, OIDC login is denied for every user
  and a warning is logged; `auto` never falls back to unrestricted access.
- `OPENID_ROLE_GROUPS` synchronizes workspace membership and roles at every
  successful OIDC login. It is a semicolon-separated list of
  `<workspace-url>:<group>=<role>` rules; roles are `OWNER`, `MAINTAINER`,
  `USER`, or `GUEST`. Group matching is case-insensitive and uses the same
  `groups` claim values as `OPENID_ALLOWED_GROUPS`. For each configured
  workspace, the highest matching role wins; a matching user is added or
  updated, and a user with no matching group is removed. Workspaces without
  rules are never changed. A missing `groups` claim is treated as "no groups",
  because some identity providers omit the claim for a user without groups
  instead of sending an empty list: such a user is removed from every
  configured workspace (a workspace's last owner is still kept). If group overage is indicated, no
  workspace role is changed. Group names containing ':', '=' or ','
  cannot be expressed in OPENID_ROLE_GROUPS.

  If `OPENID_ROLE_GROUPS` is set without `OPENID_ALLOWED_GROUPS`, a startup
  warning is logged: an identity provider that stops sending the `groups` claim
  then removes each user from every configured workspace at the next login.
  Without any resolved rule, the login does not use a transaction.

  Rules are resolved against the account database on every OIDC callback.
  Workspace creation, re-creation or a changed URL is reflected on the next
  login without restarting the account service. A failed resolution (for
  example a transient database error) fails that login and is retried on the
  next one.
  Invalid rules and rules for unknown workspaces are ignored with a warning
  that does not contain group names.

  Accounts without an OIDC identity are never changed, and a workspace's last
  owner is never demoted or removed by OIDC synchronization. PostgreSQL and
  CockroachDB serialize OIDC owner demotions and removals per workspace, so two
  concurrent logins cannot remove every owner. Account creation or linking,
  invite joining and all role changes run in one transaction on these backends;
  a synchronization failure rolls back all of them. Synchronization requires a
  transactional account database and otherwise fails before account changes.

  The identity provider is authoritative for workspaces listed in
  `OPENID_ROLE_GROUPS`: manual membership and role changes there are
  overwritten at the user's next OIDC login. Changes take effect on the next
  login. Synchronization runs only on OIDC logins: a user removed from every
  group keeps the membership until the next OIDC login, and keeps it if they
  sign in with a password or OTP instead. Removing a membership follows `leaveWorkspace`: the workspace Employee
  remains active to preserve the person's workspace history, and existing
  sessions are not terminated. Employee deactivation and immediate session
  revocation are separate administrative operations. Synchronization also runs
  after an invite join, so a user who joins a configured workspace through an
  invite without a matching group is removed during that same login.
- `OPENID_TRUST_EMAIL=true` treats an ID-token email as verified only when the
  token issuer exactly matches `OPENID_ISSUER` and its `tid` matches the tenant
  in an issuer of the form
  `https://login.microsoftonline.com/<tenant-id>/v2.0`. An `email_verified` or
  `xms_edov` claim also verifies the email without this setting. A verified
  `email` from the userinfo endpoint remains a fallback.
  This trusts tenant administrators, because they can set mail and UPN
  attributes. It never applies to B2B guests or accounts from another
  identity provider (`#EXT#` username, a foreign `idp` claim or `acct=1`),
  whose email is controlled by their home directory. `email_verified` and
  `xms_edov` only verify the `email` claim itself, never a
  `preferred_username` fallback.
- A verified email links the login to an existing Huly account with that
  address. Only use identity providers whose `email_verified` claim is
  trustworthy; some providers let users edit their address and still report
  it as verified.
- `OPENID_SIGNUP_FOR_ALLOWED_GROUPS=true` permits OpenID Connect account
  creation for users who pass a non-empty `OPENID_ALLOWED_GROUPS` allowlist,
  even when signup is globally disabled. It does not enable password signup.
- `OPENID_PROMPT` optionally adds the OIDC `prompt` authorization parameter.
  It accepts `select_account`, `login`, `consent`, or `none`; space-separated
  combinations are allowed except that `none` must be used alone. Invalid
  values are ignored and produce a startup warning.

Example:

```sh
OPENID_ISSUER=https://idp.example.com/realms/example
OPENID_ALLOWED_GROUPS=huly-users,huly-admins
OPENID_SIGNUP_FOR_ALLOWED_GROUPS=true
OPENID_PROMPT=select_account
```

Workspace role synchronization example:

```sh
OPENID_ALLOWED_GROUPS=auto
OPENID_ROLE_GROUPS=engineering:huly-admins=OWNER;engineering:huly-users=USER;support:huly-users=GUEST
```

A user who is denied by the group allowlist is redirected to the login page,
which shows a localized "not authorized to sign in" message. No account,
person, or social identity is created for a denied user.

### Email linking

- An existing OIDC identity (`sub`) is authoritative. If its verified email
  already belongs to a different person, the login stays on the OIDC person,
  the conflict is logged (`oidc_email_conflict`), and the other person's email
  identity is neither attached nor confirmed.
- The `admin` token claim derived from `ADMIN_EMAILS` is only issued when the
  email identity belongs to the person that is logging in.
- Deleted social identities are ignored when an OIDC login is matched to an
  existing person.

Only the email and group-related ID-token claims required for these decisions
are retained during the callback. Raw tokens, claim objects, and group values
are not logged; group-access denial events log only the subject and candidate
email.

### Bounded sessions (stage 1)

`OPENID_SESSION_LIFETIME` opts new OIDC logins into a fixed Huly session lifetime,
expressed as integer seconds from **60 through 31536000** (inclusive). For example,
`OPENID_SESSION_LIFETIME=3600` requires reauthentication after one hour. The value
is read once when the OIDC provider is registered; restart account-service after
changing it. Each successful login receives a fresh deadline.

Unset retains legacy behavior: no JWT expiry and a one-year account cookie. One
startup warning names the unset variable. Invalid values (including empty values,
fractional seconds and `idp`) fail startup instead of silently disabling the
configured lifetime. The provider otherwise retains its normal discovery retries
and temporary 503 responses while discovery is pending.

Configured sessions carry `exp` and `extra.authMethod: 'oidc'` in addition to the
usual provider login claims. Account/workspace reissue paths preserve the original
deadline; creating/joining/leaving a workspace does not renew the session, and
reissue does not copy `sub` or `grant` or broaden existing permissions. The account
cookie only drops the workspace and keeps the remaining claims, including the
deadline; it expires at the earlier of that deadline or one year. The frontend warns five minutes before expiry, or
immediately on connection when less time remains, so users can save unsent work.

Transactors reject new requests at expiry and remove an expired OIDC session from
broadcast/session maps on its next tick (within one second). A terminating error
uses the negotiated encoding/compression; if delivery stalls, the socket is closed
within another 250 ms independently of logout queue publication. A reconnect with
an expired OIDC JWT receives a terminating handshake error, and the server closes
that rejected socket after another 250 ms. Every logout entry point (account menu,
rejected workspace selection, unauthorized connection) waits at most one second for
cookie deletion before clearing local credentials, closing the client and returning
to login, even when account-service is unavailable. The same bound applies when a
workspace selection is rejected at startup while the browser holds only the account
cookie, because the client cannot tell the session kind there; a cookie that
outlives a slow deletion is still verified by the server on its next use. With a
suspended/offline browser this happens on resume/reconnect. Event-loop stalls can
delay timers.

Only the newly marked OIDC sessions opt into active socket expiry and the bounded
logout wait. Existing unbounded JWTs, password/OTP/Google/GitHub logins and active
API/grant sockets retain their behavior. Existing finite JWT deadlines are retained
on account-token reissue as well. No schema migration is needed.

Rollout:

1. Upgrade **all account-service and transactor replicas**, together with the
   frontend, with the variable unset. Older account services can strip `exp`;
   older transactors do not end active sessions.
2. Set a valid lifetime on all account-service replicas and restart them.
3. Test a new OIDC login, invite join, workspace creation, expiry while connected
   and reconnect after expiry. Old unbounded JWTs remain valid: enabling the
   variable does not retroactively invalidate them.

Rollback: first unset the variable on all account-service replicas and restart
them. Keep the new account-service replicas, transactors and frontend through the
longest previously configured lifetime so already-issued bounded sessions still
expire correctly. Only then roll back the implementation. Removing the variable
affects future logins; it does not extend existing bounded sessions.

This stage is a fixed-TTL mitigation for #10833. It does **not** adopt IdP-granted
lifetimes, store provider credentials, refresh tokens, or immediately revoke access
when a user is deleted at the IdP. Those require later stages. Other services with
long-lived sockets (collaboration, streams, etc.) are not swept here. Users who can
also authenticate by password/OTP/recovery can still obtain independent sessions;
OIDC-only access requires restricting those alternative login methods separately.
