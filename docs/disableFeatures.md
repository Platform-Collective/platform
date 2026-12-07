# Overview

A configuration guide, for self-hosted users. For product name, icons and login look see [branding.md](./branding.md).

## Disable features
Installation could have force disabled one of unused features for all workspaces.

Please set a DISABLED_FEATURES environment variable for front service container, a comma separated list is supported.

- auto-translate - Will disable auto translate
- github - Will disable Github
- mailboxes - Will disable Huly Mail
- export - Will disable export
- integrations - Will disable all integrations
- backup - Will disable backup UI
- invites - Will disable invites UI
- documents - Will disable Control Documents
- calendar - Will disable Calendar UI
- inventory - Will disable inventory
- survey - Will disable Surveys
- lead - Will disable leada
- products - Will disable products
- telegram - Will disable telegram
- recruit - Will disable Recruit
- training - Will disable trainings
- testManagement - Will disable test management
- process - Will disable process module
- cards - Will disable cards

## Per-branding disabled features

When serving multiple brands/hosts from one installation (see `BRANDING_URL`),
features can also be disabled per host by adding a `disabledFeatures` key
(same comma-separated format) to a branding entry. The lists from
`DISABLED_FEATURES` and the matched branding are merged, so the environment
variable acts as the installation-wide baseline and brandings can only extend
it:

```json
{
  "tracker.example-client.com": {
    "title": "Example Client Tracker",
    "disabledFeatures": "recruit,lead,inventory,training"
  }
}
```

Note that per-branding `disabledFeatures` only affect the client: they hide
UI surfaces and filter the model loaded by the browser or desktop client
for that host. They are not an access control: server-side services do
not read this setting, and users of one brand can reach the same
workspaces and data through any other host of the installation. Use
separate installations when features must be enforced on the server.
