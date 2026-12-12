# Branding

The product name, logo and icons are set per host in configuration files.
Nothing about the brand is hardcoded: an installation without branding
configuration gets a neutral look named **Platform**.

Each key in the branding files is a host name with port, as it appears in the
browser address bar.

## Front service

The front service reads the file at `BRANDING_URL` (example:
`dev/prod/public/branding.json`).

```json
{
  "app.example.com": {
    "title": "Acme Workspace",
    "loginLogo": {
      "light": "/acme/logo-dark-text.svg",
      "dark": "/acme/logo-light-text.svg",
      "alt": "Acme Workspace"
    },
    "links": [
      { "rel": "icon", "href": "/acme/favicon.svg", "type": "image/svg+xml" },
      { "rel": "shortcut icon", "href": "/acme/favicon.ico", "sizes": "any" },
      { "rel": "apple-touch-icon", "href": "/acme/apple-touch-icon.png" },
      { "rel": "manifest", "href": "/acme/site.webmanifest" }
    ]
  }
}
```

| Field | Default | Effect |
|---|---|---|
| `title` | `Platform` | Browser tab title and product name in the UI. Texts that mention the product (for example “Start using …”, “… Mail”, “Open … Docs”) use this value. |
| `loginLogo` | none | Logo above the login card and in the onboarding header. Either an image URL, or an object with `light` and `dark` images for the light and dark themes and an `alt` text (defaults to `title`). Without it, the login page shows no logo and the onboarding header shows `title`. |
| `links` | none | `<link>` tags added to the page: favicons, touch icon, web app manifest. Without it, the icons from `index.html` are used. |

Images can be served by the front service itself (put them next to
`branding.json`) or from any URL the browser can reach.

## Account service

The account service reads the file at `BRANDING_PATH` (example:
`dev/branding.json`). The host is taken from the `Origin` or `Referer` of the
request.

```json
{
  "app.example.com": {
    "key": "acme",
    "title": "Acme Workspace",
    "protocol": "https",
    "language": "en"
  }
}
```

The product name in account emails (sign-up confirmation, password recovery
and setup, invitations, sign-in codes) and in authenticator apps is taken from:

1. `title` of the host in this file;
2. the `PRODUCT_NAME` environment variable of the account service;
3. `Platform`.

Set `title` in **both** files so the UI and the emails use the same name.

## Translations

Translation strings refer to the product as `{app}`. The value is filled in
automatically from `title` (front) or from the rules above (account emails), so
a new string does not need any extra code to mention the product:

```json
"StartUsing": "Start using {app}"
```

## Upgrading an existing installation

Hosts with `title` and `links` keep their name and icons. Other changes:

- texts that used to say “Huly” now use `title`, or `Platform` for hosts
  without `title`;
- account emails for hosts without `title` and without `PRODUCT_NAME` say
  `Platform`;
- the onboarding header no longer shows the built-in icon: it shows
  `loginLogo` when configured, otherwise the product name.

To keep the previous name, set `title` in both files, or `PRODUCT_NAME` for the
account service.
