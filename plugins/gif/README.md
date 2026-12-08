# @hcengineering/gif

Plugin ids, types and model metadata for the GIF picker: the workspace GIF library and the optional GIPHY tab.

## GIPHY (optional)

The GIPHY tab is shown only when the `GIPHY_API_KEY` environment variable is set for the front service
(it reaches the browser through `config.json`). Without it the picker offers emoji and the workspace library only.

- **Requests go from each member's browser to GIPHY.** GIPHY's API terms require client-side requests and no proxying.
  The key is therefore visible to the browser by design.
- **GIPHY GIFs are hot-linked, never stored.** A message with a GIPHY GIF holds the media URL.
- **Sent GIFs are click-to-load for readers.** In a sent message, a message preview, or a read-only document,
  an external (GIPHY) GIF is shown as a placeholder with its title and a "Load GIF" button. The reader's browser
  makes no request to GIPHY (neither the image nor the API) until they click it. In an editable view (the composer,
  a message being edited, or a document or description the reader can edit) the GIF loads directly, as before.
- **Automatic loading is a workspace setting.** A workspace admin can switch on "Load GIPHY GIFs automatically" in
  Settings, GIF library, for workspaces whose privacy rules allow it. Readers' browsers then contact GIPHY as soon as
  a message with a GIPHY GIF is shown. It is off by default, and a workspace without the setting keeps click-to-load.
- **Removing the key** hides the GIPHY tab and stops searches. GIFs sent earlier are still in messages, but readers
  only contact GIPHY if they choose to load one.
- GIFs from the workspace library are stored in the workspace and do not contact GIPHY.

## Turning the GIF feature off

A workspace admin can switch off "Enable GIFs" in Settings, GIF library. The emoji button then opens the regular
emoji picker, with no GIF tabs. GIFs that were already sent stay visible. Both switches are stored in one row
(`GifSettings`) that only a workspace owner or maintainer can write; the server refuses anyone else. A workspace
without the row has GIFs on and click-to-load, as before.

Enabling GIPHY is an explicit operator choice. Leave `GIPHY_API_KEY` unset to keep the picker inside the workspace.
