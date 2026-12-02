# Docker Compose dev image

## Running platform inside docker compose

```bash
rush build
rush bundle
rush docker:build
docker compose up -d --force-recreate
```

## Thumbnail previews

Set `ACCOUNTS_URL` on the preview service to enable previews for signed-in members whose session cookie has no workspace.
The Compose configuration already sets it. If the setting is absent, the service warns once at startup and workspace-less
nonprivileged account sessions receive HTTP 401 on preview routes. Workspace-scoped and privileged preview requests still work.

Upgrade the account and preview pods. After the upgrade, existing users need to sign out and back in to replace
their session cookies. A new workspace-scoped token from auto-join works for the invited workspace. A session
cookie created from a newly issued auto-join token cannot use the workspace-less membership lookup.

For workspace-less member cookies, new members may wait up to 30 seconds for thumbnails and removed members may
retain thumbnail access for up to 30 seconds while the service refreshes its cached membership decision.

Browsers can store thumbnails and must revalidate them before reuse. The preview pod checks authorization
before responding to a matching ETag with 304. This applies to workspace-less, workspace-scoped, and privileged
thumbnail requests. Browsers can continue using responses cached earlier until their original freshness expires.
With the preview disk cache enabled, a matching validator skips reading the thumbnail body on a cache hit.
Without the disk cache, the pod still generates the thumbnail, and a 304 saves the transfer to the browser.
Give each preview instance its own `CACHE_PATH`. At startup it reclaims cache files left by the previous process.
If the directory still holds files from a pre-upgrade version, clear that cache directory after stopping its old pod.

Bypass CDN and other shared caches for authenticated thumbnails during the preview rollout. After the last old
preview replica stops serving, purge its previously cached authenticated thumbnails before restoring normal routing.
Shared caches that honor `Cache-Control` will no longer serve hits for authenticated thumbnails. Bypass shared
caching again before rolling back to a preview version that serves these thumbnails with public caching.

## Receiving emails locally

Emails (sign-in codes, invites, notifications) go to a local Mailpit inbox with the mail overlay:

```bash
docker compose -f docker-compose.yaml -f docker-compose.mail.yaml up -d
```

Open the inbox at http://localhost:8025. With the overlay the login page switches to sign-in by email code.
Email notifications reach only users with a verified email who enabled email delivery in Settings → Notifications.

## Running ElasticVUE to check elastic intance

```bash
docker run -p 8082:8080 -d cars10/elasticvue
```

## Running Local NPM registry with Docker

```bash
docker run -it --rm --name verdaccio -p 4873:4873 verdaccio/verdaccio
```

```bash
npm set registry http://localhost:4873
npm adduser
npm login
```

Verdaccio will be available via HTTP http://localhost:4873