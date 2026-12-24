<!-- SPDX-License-Identifier: EPL-2.0 -->

# Workspace themes

Operators can offer stylesheets that workspace owners apply to a workspace. Add a `themes` array to
the relevant host entry in the branding configuration served from `BRANDING_URL`.

```json
{
  "app.example.com": {
    "themes": [
      { "id": "compact", "label": "Compact", "href": "themes/compact.css" },
      { "id": "contrast", "label": "High contrast", "href": "/themes/contrast.css" }
    ]
  }
}
```

- **`id`** is a stable identifier with up to 64 letters, digits, periods, underscores or hyphens.
  Keep the ID when updating a theme so workspaces retain their selection.
- **`label`** is the operator-provided name in the selection list and can contain up to 100 characters.
- **`href`** is an absolute HTTP(S) URL or a path relative to the front origin. Both web and desktop
  resolve `themes/compact.css` to `/themes/compact.css` on their front host. Serve stylesheets with
  `Content-Type: text/css` and make any referenced assets reachable from the client.

The client trims the fields, skips malformed entries and keeps the first valid entry for each ID.
The catalog contains at most 50 valid entries. Reload the client to pick up branding changes. Configure
stylesheet and asset hosts that you trust, as those hosts receive requests from workspace members.

Owners choose a theme under **Settings > Workspace > General > Workspace theme**. The workspace
stores the selected ID. Choosing **Default** clears the custom selection by storing `null`.
Members see the selected theme when they open the workspace. An absent, empty or invalid catalog hides
the selector. A missing theme ID or a failed stylesheet load falls back to the built-in appearance.
A theme removed from the catalog can be restored by reusing its ID.

Install the server release with the owner check before enabling the catalog. Clients that predate
workspace themes continue to show the built-in appearance. Existing `{id,label,href}` catalogs and
stored IDs require no migration.
