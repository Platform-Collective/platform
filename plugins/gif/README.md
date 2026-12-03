# @hcengineering/gif

Plugin ids, types and model metadata for the GIF picker: the workspace GIF library and the optional GIPHY tab.

## GIPHY (optional)

The GIPHY tab is shown only when the `GIPHY_API_KEY` environment variable is set for the front service
(it reaches the browser through `config.json`). Without it the picker offers emoji and the workspace library only.

- **Requests go from each member's browser to GIPHY.** GIPHY's API terms require client-side requests and no proxying.
  The key is therefore visible to the browser by design.
- **GIPHY GIFs are hot-linked, never stored.** A message with a GIPHY GIF holds the media URL, so every member who reads
  that message, or a preview of it, loads the image from GIPHY's media host.
- **Removing the key does not stop that.** It hides the GIPHY tab and stops searches. The key is read only when
  searching or fetching trending; rendering a message does not use it, so GIFs sent earlier keep loading from the
  GIPHY media host.
- GIFs from the workspace library are stored in the workspace and do not contact GIPHY.

Enabling GIPHY is an explicit operator choice. Leave `GIPHY_API_KEY` unset to keep the picker inside the workspace.
